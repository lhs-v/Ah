import type { ReactNode } from "react";
import Link from "next/link";
import { db } from "@/db/client";
import { loadInboxCounts, type InboxCounts } from "@/inbox/counts";
import { loadRepairDeck } from "@/inbox/load-repair";
import { loadCitationDeck } from "@/inbox/load-citation";
import { loadAuthorDeck } from "@/inbox/load-author";
import { loadConceptDeck } from "@/inbox/load-concept";
import { VENUE_ARXIV_HREF, loadVenueDeck, parseVenueScope } from "@/inbox/load-venue";
import { STREAM_META, firstStream, inboxHref, parseStream, type StreamKey } from "@/inbox/streams";
import { backLabel, backLinkRedundant, isInternalFrom, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD } from "@/app/home/home-scale";
import { AbsorbedNotices } from "./repair-card";
import InboxRail from "./inbox-rail";
import InboxStage from "./inbox-stage";
import { StageEmpty, cardFrame, exitTarget, mutedLine, questionStyle, streamHref } from "./stage-parts";

// /inbox = 사람이 판단해야 끝나는 일의 유일한 처리 화면(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §0 H1 · §3).
// 왼쪽 레일(여섯 흐름 — loadInboxCounts 한 벌) + 오른쪽 무대(그 흐름의 카드 한 장). 서버는 수 + **고른 흐름 하나**의 데이터만 읽는다.
//   ?stream=<key>  고른 흐름. 없으면 수가 있는 첫 흐름(전부 0이면 첫 흐름).
//   ?scope=arxiv   출처 확정(venue)의 선택 목록 — 게재처 없는 arXiv 논문(대기 수 밖, 스펙 H6).
//   ?paper= · ?mode=focus · ?expand=  옛 여정 큐 링크 계약(insights/paper-next-action.ts·논문 페이지 collapsed 카드) — 흐름 없이 와도
//                  수집 복구로 가고, ?paper=·?expand=가 가리킨 논문 카드가 맨 앞에 선다(목록·한 편 모드는 무대가 대신한다).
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
  const back = exitTarget(from); // 무대의 Esc와 같은 곳

  let stage: ReactNode;
  if (stream === "repair") {
    // 수집 복구·메타 확인 — 옛 링크(?paper=·?expand=)가 가리킨 논문 카드를 맨 앞에. 흡수 알림은 카드 위, 상한·노트 대기는 아래 한 줄.
    const deck = await loadRepairDeck(db, journeyParams.paper ?? journeyParams.expand);
    const status = [
      deck.total > deck.items.length ? `앞 ${deck.items.length}편을 싣는다 — 처리하면 다음 편이 이어서 온다(전체 ${deck.total}편)` : null,
      deck.awaitingNotes > 0 ? `정리 노트를 기다리는 논문 ${deck.awaitingNotes}편 — 판단할 것 없음(노트가 나오면 개념·벤치마크 연결이 자동으로 붙는다)` : null,
    ].filter((s): s is string => s != null);
    stage = (
      <InboxStage
        stream="repair" from={from} mode="cards" items={deck.items}
        above={deck.absorbedNotices.length > 0 ? <AbsorbedNotices notices={deck.absorbedNotices} /> : undefined}
        below={status.length > 0 ? <>{status.map((s) => <p key={s} style={mutedLine}>{s}</p>)}</> : undefined}
      />
    );
  } else if (stream === "citation") {
    stage = <InboxStage stream="citation" from={from} mode="cards" items={await loadCitationDeck(db)} />;
  } else if (stream === "author") {
    stage = <InboxStage stream="author" from={from} mode="cards" items={await loadAuthorDeck(db)} />;
  } else if (stream === "concept") {
    stage = <InboxStage stream="concept" from={from} mode="cards" items={await loadConceptDeck(db)} />;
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
//   alias → /institutions(미귀속 표기 표) — 태스크 5
// 카드 무대가 있는 흐름은 위 분기가 먼저 받는다 — 무대 등록표(inbox-stage.tsx CARDS)와 같은 흐름.
type InterimStream = Exclude<StreamKey, "repair" | "citation" | "author" | "venue" | "concept">;
const INTERIM_LABEL: Record<InterimStream, string> = {
  alias: "기관 목록의 미귀속 표기 표에서 처리",
};

function interimHref(stream: InterimStream, counts: InboxCounts): string | null {
  if (counts[stream] === 0) return null;
  return "/institutions";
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
