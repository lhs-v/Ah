import type { ReactNode } from "react";
import Link from "next/link";
import { db } from "@/db/client";
import { loadJourneyQueue } from "@/journey/queue";
import { loadJourneyCardData } from "@/journey/card-data";
import { loadInboxCounts, type InboxCounts } from "@/inbox/counts";
import { loadCitationDeck } from "@/inbox/load-citation";
import { loadAuthorDeck } from "@/inbox/load-author";
import { VENUE_ARXIV_HREF, loadVenueDeck, parseVenueScope } from "@/inbox/load-venue";
import { STREAM_META, firstStream, inboxHref, parseStream, type StreamKey } from "@/inbox/streams";
import { backLabel, backLinkRedundant, isInternalFrom, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD } from "@/app/home/home-scale";
import { resolveJourneyView, focusedPaperId } from "./journey-view";
import JourneyQueueClient from "./journey-queue-client";
import InboxRail from "./inbox-rail";
import InboxStage from "./inbox-stage";
import { StageEmpty, cardFrame, mutedLine, questionStyle, streamHref } from "./stage-parts";

// /inbox = 사람이 판단해야 끝나는 일의 유일한 처리 화면(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §0 H1 · §3).
// 왼쪽 레일(여섯 흐름 — loadInboxCounts 한 벌) + 오른쪽 무대(그 흐름의 카드 한 장). 서버는 수 + **고른 흐름 하나**의 데이터만 읽는다.
//   ?stream=<key>  고른 흐름. 없으면 수가 있는 첫 흐름(전부 0이면 첫 흐름).
//   ?scope=arxiv   출처 확정(venue)의 선택 목록 — 게재처 없는 arXiv 논문(대기 수 밖, 스펙 H6).
//   ?paper= · ?mode=focus · ?expand=  여정 큐의 기존 링크 계약(insights/paper-next-action.ts 등) — 흐름 없이 와도 수집 복구로 간다.
//   ?from=  복귀처(nav-back 규약) — Esc·백링크, 흐름을 옮겨도 이어 붙는다.
export const dynamic = "force-dynamic";

export default async function InboxPage(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  const rawFrom = one(searchParams.from);
  const from = isInternalFrom(rawFrom) ? rawFrom : null;
  const journeyParams = { paper: one(searchParams.paper), mode: one(searchParams.mode), expand: one(searchParams.expand) };
  const counts = await loadInboxCounts(db);
  const stream: StreamKey =
    parseStream(one(searchParams.stream) ?? undefined)
    ?? (journeyParams.paper || journeyParams.mode || journeyParams.expand ? "repair" : firstStream(counts));
  const back = from ?? "/";

  let stage: ReactNode;
  if (stream === "repair") {
    // 수집 복구·메타 확인 — 기존 여정 큐 화면을 그대로 감싼다(동작 보존). 태스크 4가 무대 카드로 옮긴다.
    const queue = await loadJourneyQueue(db);
    const view = resolveJourneyView(journeyParams, queue.items);
    const targetId = focusedPaperId(view);
    const card = targetId ? await loadJourneyCardData(db, targetId) : null;
    stage = (
      <InboxStage stream="repair" from={from} mode="passthrough">
        <JourneyQueueClient view={view} queue={queue} card={card} embedded />
      </InboxStage>
    );
  } else if (stream === "citation") {
    stage = <InboxStage stream="citation" from={from} mode="cards" items={await loadCitationDeck(db)} />;
  } else if (stream === "author") {
    stage = <InboxStage stream="author" from={from} mode="cards" items={await loadAuthorDeck(db)} />;
  } else if (stream === "venue") {
    // 출처 확정 — 기본은 대기 목록(미연결), ?scope=arxiv는 대기 수에 넣지 않는 선택 목록(스펙 H6).
    const scope = parseVenueScope(one(searchParams.scope));
    const deck = await loadVenueDeck(db, scope);
    const keep = (href: string) => (from ? withFrom(href, from) : href);
    stage = scope === "arxiv" ? (
      <InboxStage
        stream="venue" from={from} mode="cards" items={deck.items}
        above={
          <p style={mutedLine}>
            게재처 없는 arXiv 논문 {deck.arxivCount}편 — 대기가 아니라 원하면 지정하는 선택 목록입니다.{" "}
            <Link href={streamHref("venue", from)} style={{ color: "var(--link)" }}>← 대기 목록으로</Link>
          </p>
        }
      />
    ) : (
      <InboxStage
        stream="venue" from={from} mode="cards" items={deck.items}
        below={deck.arxivCount > 0 ? (
          <p style={mutedLine}>
            <Link href={keep(VENUE_ARXIV_HREF)} style={{ color: "var(--link)" }}>
              게재처 없는 arXiv 논문 {deck.arxivCount}편 — 원하면 지정 →
            </Link>
          </p>
        ) : undefined}
      />
    );
  } else {
    stage = (
      <InboxStage stream={stream} from={from} mode="handoff">
        <InterimHandoff stream={stream} count={counts[stream]} href={interimHref(stream, counts)} />
      </InboxStage>
    );
  }

  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: FS[0], marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      <h1 style={{ marginTop: 0, marginBottom: GAP.block }}>{tFull("inbox")}</h1>
      <div className="inbox-cols">
        <InboxRail counts={counts} current={stream} from={from} />
        <div style={{ minWidth: 0 }}>{stage}</div>
      </div>
    </main>
  );
}

// ── 임시: 아직 카드가 없는 흐름(태스크 5에서 제거) ─────────────────────────────────────────────
// 카드 자리에 기존 처리 화면으로 가는 **실제 링크**를 둔다(자리표시자 금지). 0건이면 빈 상태 그대로.
//   concept → /concepts/proposals · alias → /institutions(미귀속 표기 표) — 태스크 5
// 카드 무대가 있는 흐름(citation·author·venue)과 감싼 흐름(repair)은 위 분기가 먼저 받는다 — 무대 등록표(inbox-stage.tsx CARDS)와 같은 흐름.
type InterimStream = Exclude<StreamKey, "repair" | "citation" | "author" | "venue">;
const INTERIM_LABEL: Record<InterimStream, string> = {
  alias: "기관 목록의 미귀속 표기 표에서 처리",
  concept: "개념 제안 화면에서 처리",
};

function interimHref(stream: InterimStream, counts: InboxCounts): string | null {
  if (counts[stream] === 0) return null;
  if (stream === "alias") return "/institutions";
  return "/concepts/proposals";
}

function InterimHandoff({ stream, count, href }: { stream: InterimStream; count: number; href: string | null }) {
  const meta = STREAM_META[stream];
  return (
    <section aria-label={meta.label} style={cardFrame}>
      <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, flexWrap: "wrap" }}>
        <h2 style={questionStyle}>{meta.question}</h2>
        {count > 0 && <span style={{ ...mutedLine, marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>{count}건</span>}
      </div>
      {href == null ? (
        <StageEmpty stream={stream} />
      ) : (
        <>
          <p style={{ margin: 0, fontSize: FS[1] }}>
            <Link href={withFrom(href, inboxHref(stream))} style={{ color: "var(--link)" }}>{INTERIM_LABEL[stream]} →</Link>
          </p>
          <p style={mutedLine}>{meta.effect}</p>
        </>
      )}
    </section>
  );
}
