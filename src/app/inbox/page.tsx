import type { ReactNode } from "react";
import Link from "next/link";
import { db } from "@/db/client";
import { loadInboxCounts } from "@/inbox/counts";
import { loadRepairDeck } from "@/inbox/load-repair";
import {
  CITATION_LLM_HREF, citationLlmCountLabel, citationLlmLabel, countCitationLlmRecent, loadCitationDeck, loadCitationLlmDeck,
  parseCitationScope,
} from "@/inbox/load-citation";
import { loadAuthorDeck } from "@/inbox/load-author";
import { loadConceptDeck } from "@/inbox/load-concept";
import { loadAliasDeck } from "@/inbox/load-alias";
import {
  VENUE_ARXIV_HREF, VENUE_LLM_HREF, loadVenueDeck, parseVenueScope, venueLlmCountLabel, venueLlmLabel, venueOptionalLabel,
} from "@/inbox/load-venue";
import {
  LLM_TURN_SCOPE, LLM_TURN_UNIT, llmTurnListHref, loadInboxLlmTurn, loadLlmTurnList, loadLlmTurnState, type LlmTurnStream,
} from "@/inbox/llm-turn";
import { llmTurnText } from "@/inbox/llm-turn-text";
import { LLM_TURN_HREF, firstStream, parseStream, type StreamKey } from "@/inbox/streams";
import { backLabel, backLinkRedundant, isInternalFrom, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD } from "@/app/home/home-scale";
import AbsorbedNotices from "@/app/home/absorbed-notice";
import InboxRail from "./inbox-rail";
import InboxStage from "./inbox-stage";
import OutsideLibrary from "./outside-library";
import { LeadMissingLine, LlmTurnLine, LlmTurnList, exitTarget, mutedLine, streamHref } from "./stage-parts";

// /inbox = 사람이 판단해야 끝나는 일의 유일한 처리 화면(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §0 H1 · §3).
// 왼쪽 레일(여섯 흐름 — loadInboxCounts 한 벌) + 오른쪽 무대(그 흐름의 카드 한 장). 서버는 수 + **고른 흐름 하나**의 데이터만 읽는다.
//   ?stream=<key>  고른 흐름. 없으면 수가 있는 첫 흐름(전부 0이면 첫 흐름).
//   ?scope=arxiv   출처 확정(venue)의 선택 목록 — 출처가 없는 논문(arXiv 전용 + 출처 문자열 없는 업로드, 대기 수 밖, 스펙 H6).
//   ?scope=llm     인용 확인(citation)의 선택 목록 — LLM(verify.citation)이 최근 30일에 판정한 쌍(대기 수 밖, 스펙 §7).
//                  출처 확정(venue)에서는 LLM(verify.venue)이 최근 30일에 지정한 출처(대기 수 밖, 스펙 §7) — 같은 모양.
//   ?scope=turn    인용·출처의 기계 차례 목록 — LLM 검증 잡이 볼 차례인 대기(읽기 전용 — 판단할 것이 없다, src/inbox/llm-turn.ts).
//   ?paper= · ?mode=focus · ?expand=  옛 여정 큐 링크 계약(insights/paper-next-action.ts·논문 페이지 collapsed 카드) — 흐름 없이 와도
//                  수집 복구로 가고, ?paper=·?expand=가 가리킨 논문 카드가 맨 앞에 선다(목록·한 편 모드는 무대가 대신한다).
//   ?from=  복귀처(nav-back 규약) — 백링크, 흐름을 옮겨도(레일) 이어 붙는다.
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
  const back = exitTarget(from);
  // 기계 차례(LLM 검증 잡이 볼 차례) — 레일의 "LLM n"과 인용·출처 흐름 아래 상태 줄이 같은 수를 읽는다. 상태 줄은 수가 0이어도 그린다:
  // 카드가 안 뜨는 것이 "LLM이 다 봐서"인지 "LLM이 안 돌아서"인지를 화면이 말해야 한다(10-04 사용자).
  const llmTurn = await loadInboxLlmTurn(db);
  const now = new Date();
  const turnText = async (s: LlmTurnStream) => llmTurnText(llmTurn[s], LLM_TURN_UNIT[s], await loadLlmTurnState(db, s, now), now.getTime());
  const turnLine = async (s: LlmTurnStream) => (
    <LlmTurnLine
      text={await turnText(s)} jobsHref={LLM_TURN_HREF}
      listHref={llmTurn[s] > 0 ? (from ? withFrom(llmTurnListHref(s), from) : llmTurnListHref(s)) : null}
    />
  );
  const turnList = async (s: LlmTurnStream) => (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.block }}>
      <p style={mutedLine}>
        {await turnText(s)}. 판단 대기가 아닙니다 — LLM이 정하지 못한 것만 대기 목록에 올라옵니다.{" "}
        <Link href={streamHref(s, from)} style={{ color: "var(--link)" }}>← 대기 목록으로</Link>
      </p>
      <LlmTurnList rows={await loadLlmTurnList(db, s)} from={llmTurnListHref(s)} />
    </div>
  );
  const scopeRaw = one(searchParams.scope);

  let stage: ReactNode;
  if (stream === "repair") {
    // 수집 복구·메타 확인 — 옛 링크(?paper=·?expand=)가 가리킨 논문 카드를 맨 앞에. 흡수 알림은 카드 위(홈 정리 블록과 같은
    // 컴포넌트 — 제목 링크의 복귀처만 이 흐름), 상한·노트 대기는 아래 한 줄.
    // 서재 밖 논문(arXiv에 없는 대화 포착 — 2026-11-24)은 노트 대기 줄 아래 접힌 회색 목록(기록 — 대기 수 밖).
    const lead = journeyParams.paper ?? journeyParams.expand;
    const deck = await loadRepairDeck(db, lead);
    const status = [
      deck.total > deck.items.length ? `앞 ${deck.items.length}편을 싣는다 — 처리하면 다음 편이 이어서 온다(전체 ${deck.total}편)` : null,
      deck.awaitingNotes > 0 ? `정리 노트를 기다리는 논문 ${deck.awaitingNotes}편 — 판단할 것 없음(노트가 나오면 개념·벤치마크 연결이 자동으로 붙는다)` : null,
    ].filter((s): s is string => s != null);
    stage = (
      <InboxStage
        stream="repair" items={deck.items}
        above={lead && deck.leadMissing || deck.absorbedNotices.length > 0 ? (
          <>
            {/* 안전망: 가리킨 논문이 덱에 없으면(처리 중·끝남) 말없이 다른 카드를 세우지 않고 한 줄로 알린다. */}
            {lead && deck.leadMissing && <LeadMissingLine paperId={lead} />}
            {deck.absorbedNotices.length > 0 && <AbsorbedNotices notices={deck.absorbedNotices} from={streamHref("repair", null)} />}
          </>
        ) : undefined}
        below={status.length > 0 || deck.outside.length > 0 ? (
          <>
            {status.map((s) => <p key={s} style={mutedLine}>{s}</p>)}
            <OutsideLibrary items={deck.outside} />
          </>
        ) : undefined}
      />
    );
  } else if (stream === "citation") {
    // 인용 확인 — 기본은 대기 목록(사람 차례), ?scope=llm은 LLM이 최근 30일에 판정한 쌍의 선택 목록(대기 수 밖 — 스펙 §7).
    const keep = (href: string) => (from ? withFrom(href, from) : href);
    if (scopeRaw === LLM_TURN_SCOPE) {
      stage = await turnList("citation");
    } else if (parseCitationScope(scopeRaw) === "llm") {
      const items = await loadCitationLlmDeck(db);
      stage = (
        <InboxStage
          stream="citation" items={items}
          above={
            <p style={mutedLine}>
              {citationLlmCountLabel(items.length)}. 판단 대기가 아닌 선택 목록입니다 — 판정을 취소한 쌍은 인용 확인으로 갑니다.{" "}
              <Link href={streamHref("citation", from)} style={{ color: "var(--link)" }}>← 대기 목록으로</Link>
            </p>
          }
        />
      );
    } else {
      // 아래 줄: 기계 차례 상태(늘 — 수·지금 상태·마지막 회차) · 최근 LLM 판정 목록(있을 때만).
      const llmRecent = await countCitationLlmRecent(db);
      stage = (
        <InboxStage
          stream="citation" items={await loadCitationDeck(db)}
          below={
            <>
              {await turnLine("citation")}
              {llmRecent > 0 && (
                <p style={mutedLine}>
                  <Link href={keep(CITATION_LLM_HREF)} style={{ color: "var(--link)" }}>{citationLlmLabel(llmRecent)} →</Link>
                </p>
              )}
            </>
          }
        />
      );
    }
  } else if (stream === "author") {
    stage = <InboxStage stream="author" items={await loadAuthorDeck(db)} />;
  } else if (stream === "concept") {
    stage = <InboxStage stream="concept" items={await loadConceptDeck(db)} />;
  } else if (stream === "venue") {
    // 출처 확정 — 기본은 대기 목록(미연결 중 사람 차례), ?scope=arxiv는 대기 수에 넣지 않는 선택 목록(스펙 H6),
    // ?scope=llm은 LLM이 최근 30일에 지정한 출처의 선택 목록(스펙 §7 — 인용 scope=llm과 같은 모양).
    const scope = parseVenueScope(scopeRaw);
    const deck = await loadVenueDeck(db, scope);
    const keep = (href: string) => (from ? withFrom(href, from) : href);
    stage = scopeRaw === LLM_TURN_SCOPE ? await turnList("venue") : scope === "llm" ? (
      <InboxStage
        stream="venue" items={deck.items}
        above={
          <p style={mutedLine}>
            {venueLlmCountLabel(deck.llmCount)}. 판단 대기가 아닌 선택 목록입니다 — 지정을 취소한 논문은 출처 확정으로 갑니다.{" "}
            <Link href={streamHref("venue", from)} style={{ color: "var(--link)" }}>← 대기 목록으로</Link>
          </p>
        }
      />
    ) : scope === "arxiv" ? (
      <InboxStage
        stream="venue" items={deck.items}
        above={
          <p style={mutedLine}>
            {venueOptionalLabel(deck.arxivCount)}. 판단 대기가 아닌 선택 목록입니다.{" "}
            <Link href={streamHref("venue", from)} style={{ color: "var(--link)" }}>← 대기 목록으로</Link>
          </p>
        }
      />
    ) : (
      // 아래 줄: 기계 차례 상태(늘 — 인용 흐름과 같은 줄) · 최근 LLM 지정 목록 · 출처가 없는 논문 선택 목록(둘은 있을 때만).
      <InboxStage
        stream="venue" items={deck.items}
        below={
          <>
            {await turnLine("venue")}
            {deck.llmCount > 0 && (
              <p style={mutedLine}>
                <Link href={keep(VENUE_LLM_HREF)} style={{ color: "var(--link)" }}>{venueLlmLabel(deck.llmCount)} →</Link>
              </p>
            )}
            {deck.arxivCount > 0 && (
              <p style={mutedLine}>
                <Link href={keep(VENUE_ARXIV_HREF)} style={{ color: "var(--link)" }}>
                  {venueOptionalLabel(deck.arxivCount)} →
                </Link>
              </p>
            )}
          </>
        }
      />
    );
  } else {
    // 소속 표기(남은 한 흐름 — 여섯 흐름이 모두 카드다: 무대 등록표 inbox-stage.tsx CARDS와 같은 흐름).
    const alias: "alias" = stream;
    stage = <InboxStage stream={alias} items={await loadAliasDeck(db)} />;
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
        <InboxRail counts={counts} llmTurn={llmTurn} current={stream} from={from} />
        <div style={{ minWidth: 0 }}>{stage}</div>
      </div>
    </main>
  );
}
