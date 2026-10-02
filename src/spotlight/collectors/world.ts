/**
 * 수집기 — 바깥 변화 갈래(홈 스포트라이트 스펙 §3 world 4행).
 *   citation_surge · citation_milestone · venue_rank   paper_events(venue_change·rank_change → venue_rank) 한 질의
 *   author_profile                                      서재 3편 이상 저자의 diffAuthorSnapshots(마지막 LLM 갱신 이후)
 * 방출 쪽(수확)이 이미 일괄 적재·첫 관측·하락 후 복원을 거른 소식만 paper_events에 남기므로 여기서 다시 문턱을 걸지 않는다.
 * absorbed_duplicate는 종류가 아니다 — 인박스 흡수 알림이 맡는다(질의에서 빠진다, 스펙 §3).
 * 바깥에서 온 사실이라 actor는 "system", 확인 가치는 중립(1.0)이다.
 */
import { and, asc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { AUTHOR_ENTITY_MIN_PAPERS, authors, paperAuthors, paperEvents, papers } from "@/db/schema";
import { diffAuthorSnapshots } from "@/ingest/author-snapshot";
import { internalCitationCounts } from "@/insights/next-read";
import type { CardDraft } from "@/spotlight/types";
import { anchorKeyOf, hrefOf, linkedPaperIds, lookbackStart, num, type Collector } from "./ctx";

const SEP = " — "; // 방출 문구 관례 `${title} — ${변화}`(ingest/harvest·venues·conferences·harvest-cwc)
/** 바깥 소식의 확인 가치 — 원천이 외부 계량·목록이라 검증 재료가 없다(중립). */
export const WORLD_VERIFY = 1.0;
/** 급증의 이전 값이 0이면(Δ≥100 갈래) 비율이 정의되지 않는다 — 크기 원값을 100%로 둔다(R28). */
const SURGE_FROM_ZERO_PCT = 100;

/**
 * 완성문(paper_events.title)에서 앞의 "<논문 제목> — "을 뗀 변화 부분. 방출 뒤 제목이 바뀌었거나 null이었으면("논문 — …")
 * 첫 구분자 뒤를 쓴다. 문장을 다시 짓지 않는다 — 방출 쪽이 이미 완성문을 정했다(schema 주석 "문구 재구성 아님").
 * 화살표만은 양옆 공백 한 칸으로 맞춘다(R42): 순위 방출(harvest-cwc)은 "#3→#1"로 붙여 쓰는데, 카드의 다른 종류는
 * "이전 → 이후" 모양이라 같은 줄에서 모양이 갈린다.
 */
export function eventLine(eventTitle: string, paperTitle: string | null): string {
  let line: string;
  if (paperTitle && eventTitle.startsWith(`${paperTitle}${SEP}`)) line = eventTitle.slice(paperTitle.length + SEP.length);
  else {
    const i = eventTitle.indexOf(SEP);
    line = i >= 0 ? eventTitle.slice(i + SEP.length) : eventTitle;
  }
  return line.replace(/\s*→\s*/g, " → ");
}

const paperEventsCollector: Collector = {
  name: "paper_events",
  kinds: ["citation_surge", "citation_milestone", "venue_rank"],
  async collect({ db, now, anchors }) {
    // world 갈래 셋 다 반감기 3일 — 창이 같다. null(반감기 없음)이면 창도 없다(lookbackStart 도크).
    const since = lookbackStart("citation_surge", now);
    const rows = await db.select({
      id: paperEvents.id, paperId: paperEvents.paperId, kind: paperEvents.kind, title: paperEvents.title,
      detail: paperEvents.detail, createdAt: paperEvents.createdAt, paperTitle: papers.title,
    }).from(paperEvents)
      .innerJoin(papers, eq(papers.id, paperEvents.paperId))
      .where(and(
        inArray(paperEvents.kind, ["citation_surge", "citation_milestone", "venue_change", "rank_change"]),
        since ? gte(paperEvents.createdAt, since) : undefined,
      ))
      .orderBy(asc(paperEvents.createdAt), asc(paperEvents.id)); // 결정론 — 힙 순서에 기대지 않는다
    if (rows.length === 0) return [];
    // "서재 N편이 인용"(급증·출처/순위 변동의 근거 조각 — R40) — 다음 읽기와 같은 서재 내부 피인용 한 벌(insights/next-read)
    const internal = rows.some((r) => r.kind !== "citation_milestone") ? await internalCitationCounts(db) : new Map<string, number>();

    const out: CardDraft[] = [];
    for (const r of rows) {
      const title = r.paperTitle ?? "(제목 인식 중)";
      const d = (r.detail ?? {}) as Record<string, unknown>;
      const citedInLibrary = internal.get(r.paperId) ?? 0;
      const base = {
        subjectKind: "paper" as const, subjectId: r.paperId, href: hrefOf.paper(r.paperId),
        anchorKey: anchorKeyOf(anchors, [r.paperId]), occurredAt: r.createdAt, verify: WORLD_VERIFY,
        paperIds: [r.paperId], actor: "system" as const, subjectAlive: true, // 논문이 지워지면 소식도 cascade로 사라진다
      };
      if (r.kind === "citation_surge") {
        const from = num(d.from);
        const to = num(d.to);
        if (from == null || to == null) continue; // 재료가 깨진 행 — 숫자를 지어내지 않는다
        out.push({
          ...base, key: `citation_surge:${r.paperId}:${r.id}`, kind: "citation_surge",
          payload: { title, from, to, citedInLibrary },
          // 크기 = 증가분 ÷ 이전 값(스펙 §3), 퍼센트로(R5·R28).
          magnitudeRaw: from > 0 ? ((to - from) / from) * 100 : SURGE_FROM_ZERO_PCT,
        });
      } else if (r.kind === "citation_milestone") {
        const threshold = num(d.threshold);
        const to = num(d.to);
        if (threshold == null || threshold <= 0 || to == null) continue;
        out.push({
          ...base, key: `citation_milestone:${r.paperId}:${r.id}`, kind: "citation_milestone",
          payload: { title, threshold, to },
          magnitudeRaw: Math.log10(threshold), // 크기 = 문턱 자릿수
        });
      } else {
        out.push({
          ...base, key: `venue_rank:${r.paperId}:${r.id}`, kind: "venue_rank",
          payload: { title, line: eventLine(r.title, r.paperTitle), citedInLibrary },
          magnitudeRaw: 1, // 크기 = 1.0 고정(스펙 §3 — 게재 확인·라벨 해제·순위 변동을 한 척도로 견주지 않는다)
        });
      }
    }
    return out;
  },
};

/**
 * author_profile — profile_snapshot_at_refresh(마지막 LLM 갱신 때의 복사본)와 지금 profile_snapshot의 차이. 비교 기준이 없으면
 * (firstTime — 한 번도 갱신 안 된 저자·교정 직후) 카드가 아니다. 변화 = h-index 증감 ∨ 새 논문 ∨ 상위 10 진입(스펙 §3).
 * 키의 판별자는 **비교 기준의 fetchedAt**이다 — 다음 LLM 갱신 전까지 매주 수확이 와도 같은 카드가 재료만 갱신된다.
 * occurredAt = 지금 스냅숏을 수집한 시각(그것이 되돌아볼 창 밖이면 뺀다).
 */
const authorProfile: Collector = {
  name: "author_profile",
  kinds: ["author_profile"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("author_profile", now);
    const shelf = await db.select({ authorId: paperAuthors.authorId }).from(paperAuthors)
      .groupBy(paperAuthors.authorId)
      .having(sql`count(*) >= ${AUTHOR_ENTITY_MIN_PAPERS}`); // 저자 엔티티 편입 문턱 그대로(3편)
    if (shelf.length === 0) return [];
    const rows = await db.select({
      id: authors.id, name: authors.name, slug: authors.slug,
      snap: authors.profileSnapshot, base: authors.profileSnapshotAtRefresh,
    }).from(authors).where(and(
      inArray(authors.id, shelf.map((s) => s.authorId)),
      isNotNull(authors.profileSnapshot),
      isNotNull(authors.profileSnapshotAtRefresh),
    )).orderBy(asc(authors.slug), asc(authors.id));
    const links = await linkedPaperIds(db, "author", rows.map((r) => r.id));

    const out: CardDraft[] = [];
    for (const r of rows) {
      if (r.snap == null || r.base == null) continue; // 질의가 거르지만 타입을 좁힌다
      const diff = diffAuthorSnapshots(r.base, r.snap);
      if (diff.firstTime) continue;
      const h = diff.hIndexDelta ?? 0;
      if (h === 0 && diff.newPapers.length === 0 && diff.enteredTop10.length === 0) continue;
      const occurredAt = new Date(r.snap.fetchedAt);
      if (Number.isNaN(occurredAt.getTime()) || (since && occurredAt < since)) continue;
      const paperIds = links.get(r.id) ?? [];
      out.push({
        key: `author_profile:${r.id}:${r.base.fetchedAt}`, kind: "author_profile", subjectKind: "author", subjectId: r.id,
        payload: {
          name: r.name, hIndexDelta: diff.hIndexDelta, newPapers: diff.newPapers.length,
          enteredTop10: diff.enteredTop10.length, papers: paperIds.length,
        },
        href: hrefOf.author(r.slug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt,
        // 크기 = h-index 증분 + 새 논문 수(스펙 §3). 상위 10 진입만 있으면 0이 되므로 바닥 1.
        magnitudeRaw: Math.max(1, Math.abs(h) + diff.newPapers.length),
        verify: WORLD_VERIFY, paperIds, actor: "system", subjectAlive: true, // 저자 행은 지워지지 않는다
      });
    }
    return out;
  },
};

export const WORLD_COLLECTORS: Collector[] = [paperEventsCollector, authorProfile];
