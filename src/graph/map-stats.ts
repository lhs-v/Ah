/**
 * 특이점 지도 통계 집계 (E-2 §1.9)
 * 전량 메모리 로드 후 TS 순수 함수로 집계 — 96편 규모에서 DB 쿼리 최적화 불필요.
 */
import { papers, citations, paperReception, paperReferences, paperTasks, myAreas, taskAreaMap } from "@/db/schema";
import type { Db } from "@/db/client";
// G-1: 미분류 폴백은 query2(지도 노드)와 같은 상수를 먹는다 — 규칙이 두 곳에서 갈라지지 않게.
import { MISC_AREA } from "@/classify/my-areas";

// ---------------------------------------------------------------------------
// normalizeOrg — 소속 기관 별칭 정규화 (폴백 체인에서 호출)
// 검사 순서가 중요: deepmind를 google보다 먼저 검사해야 오분류 방지.
// ---------------------------------------------------------------------------
export function normalizeOrg(raw: string): string {
  const s = raw.toLowerCase();
  // deepmind는 google 포함 문자열보다 먼저
  if (s.includes("deepmind")) return "DeepMind";
  if (s.includes("google")) return "Google";
  if (s.includes("meta") || s.includes("facebook")) return "Meta";
  if (s.includes("microsoft")) return "Microsoft";
  if (s.includes("openai")) return "OpenAI";
  if (s.includes("anthropic")) return "Anthropic";
  if (s.includes("stanford")) return "Stanford";
  if (s.includes("uc berkeley") || s.includes("berkeley")) return "UC Berkeley";
  // MIT: 단어 경계 — "mit" 토큰이 독립 단어로 존재해야 함
  if (/\bmit\b/i.test(raw)) return "MIT";
  if (s.includes("carnegie") || s.includes("cmu")) return "CMU";
  if (s.includes("tsinghua")) return "Tsinghua";
  return raw.trim();
}

// ---------------------------------------------------------------------------
// 통계 타입
// ---------------------------------------------------------------------------
export type DivergenceEntry = {
  paperId: string;
  title: string;
  internalCitations: number;
  worldCitations: number;
  divergence: number;   // |worldRank − internalRank| 절댓값 (정렬 기준)
  signed: number;       // worldRank − internalRank (양수=서재가 세계보다 높게 평가)
  direction: "library" | "world"; // "library": 서재 내 피인용 순위 > 세계 순위
};

export type StubEntry = {
  citedTitle: string | null;
  citedArxivId: string | null;
  citers: number; // distinct paperId 수
};

export type MapStats = {
  yearHistogram: Map<number, number>;
  // E-3 §1.10 / G-1: 내 Area(myAreaName)별 **활성(active) 논문 수** — 지도 통계 도넛 소스.
  //   지도가 실제로 칠하는 것과 같은 모집단·같은 폴백(미매핑·무태스크=기타). 아래 집계 블록 주석 참조.
  areaCounts: Map<string, number>;

  divergenceTop: DivergenceEntry[];
  intentProfile: Map<string, number>; // paperId → methodology 비율
  generationDepth: Map<string, number>; // paperId → 발행연도 − median(citedYear)
  stubTop: StubEntry[];
  pendingCitations: number; // 3층 퍼지 인박스 대기(needsLlm 잔량 — 재검토 큐, §1.9)
};

// ---------------------------------------------------------------------------
// 집계 순수 헬퍼
// ---------------------------------------------------------------------------
function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** 동순위 평균 랭크 배정. values 내림차순으로 rank 1=최고. */
function averageRanks(values: number[]): number[] {
  const n = values.length;
  // 내림차순 인덱스
  const sorted = values.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v);
  const ranks = new Array<number>(n);
  let r = 0;
  while (r < n) {
    let end = r;
    while (end < n && sorted[end].v === sorted[r].v) end++;
    const avgRank = (r + end + 1) / 2; // 1-indexed 평균
    for (let k = r; k < end; k++) ranks[sorted[k].i] = avgRank;
    r = end;
  }
  return ranks;
}

// ---------------------------------------------------------------------------
// 메인 집계 함수
// ---------------------------------------------------------------------------
export async function computeMapStats(db: Db): Promise<MapStats> {
  // 전량 로드
  const [
    paperRows,
    citationRows,
    receptionRows,
    referenceRows,
    paperTaskRows,
    myAreaRows,
    taskAreaRows,
  ] = await Promise.all([
    db.select({
      id: papers.id,
      title: papers.title,
      publicationDate: papers.publicationDate,
      citationCount: papers.citationCount,
      s2Id: papers.s2Id,
      arxivId: papers.arxivId,
      mapStatus: papers.mapStatus, // areaCounts 전용(F-1 §6.6) — 다른 키는 이 필드를 보지 않는다.
    }).from(papers),
    db.select().from(citations),
    db.select({
      paperId: paperReception.paperId,
      intent: paperReception.intent,
    }).from(paperReception),
    db.select({
      paperId: paperReferences.paperId,
      citedYear: paperReferences.citedYear,
      citedS2Id: paperReferences.citedS2Id,
      citedArxivId: paperReferences.citedArxivId,
      citedTitle: paperReferences.citedTitle,
    }).from(paperReferences),
    db.select().from(paperTasks),
    db.select().from(myAreas),
    db.select().from(taskAreaMap),
  ]);

  // ── 코퍼스 ID 세트 ──
  const corpusS2 = new Set(paperRows.map((p) => p.s2Id).filter((x): x is string => x != null));
  const corpusArxiv = new Set(paperRows.map((p) => p.arxivId).filter((x): x is string => x != null));

  // ── E-3 §1.10: primaryTask → 내 Area(myAreaName) 맵. (taskAreaMap → myAreas) ──
  //   구 CWC areaName 집계를 대체 — 통계 도넛도 내 Area 기준.
  //   여기 없는 논문(무태스크·미매핑)은 아래 areaCounts에서 기타로 폴백한다(버리지 않는다 — G-1).
  const myAreaById = new Map(myAreaRows.map((a) => [a.id, a]));
  const myAreaIdByTask = new Map(taskAreaRows.map((t) => [t.taskId, t.myAreaId]));
  const primaryAreaByPaper = new Map<string, string>();
  for (const pt of paperTaskRows) {
    if (!pt.isPrimary) continue;
    const areaId = myAreaIdByTask.get(pt.taskId);
    if (!areaId) continue;
    const area = myAreaById.get(areaId);
    if (area) primaryAreaByPaper.set(pt.paperId, area.name);
  }

  // ── yearHistogram ──
  const yearHistogram = new Map<number, number>();
  for (const p of paperRows) {
    if (!p.publicationDate) continue;
    const year = parseInt(p.publicationDate.slice(0, 4), 10);
    if (isNaN(year)) continue;
    yearHistogram.set(year, (yearHistogram.get(year) ?? 0) + 1);
  }

  // ── areaCounts (G-1: 지도가 실제로 칠하는 것 = 도넛이 말하는 것 = 범례가 말하는 것) ──
  //   ① 기타 폴백: primary task가 없거나 taskAreaMap에 미매핑인 논문도 센다. 규칙은 query2의
  //      `myAreaByPaper.get(p.id) ?? MISC_AREA`와 **같은 상수·같은 뜻** — 지도는 이들을 회색 기타로
  //      칠하고 있으므로, 도넛만 이들을 버리면 같은 화면의 범례와 다른 Top3·다른 "그 외 N"을 말한다
  //      (실측 103편 중 20편이 사라져 있었다).
  //   ② mapStatus='active' 필터: 이 파일의 다른 키(yearHistogram·divergenceTop·generationDepth·
  //      stubTop·pendingCitations)는 서재 전량(내린·미입장 논문 포함)을 서술하므로 필터를 걸지 않는다.
  //      areaCounts만 걸리는 이유는 소비처가 지도 도넛·범례이고, 그 둘이 서술하는 모집단이 정확히
  //      "지도에 떠 있는 논문(active)"이기 때문. 다른 키에 이 필터를 전파하지 말 것.
  const areaCounts = new Map<string, number>();
  for (const p of paperRows) {
    if (p.mapStatus !== "active") continue;
    const areaName = primaryAreaByPaper.get(p.id) ?? MISC_AREA.name;
    areaCounts.set(areaName, (areaCounts.get(areaName) ?? 0) + 1);
  }

  // ── divergenceTop ──
  // 서재 내 피인용 수 (citations 테이블의 citedId 카운트)
  const internalCiteCount = new Map<string, number>();
  for (const c of citationRows) {
    internalCiteCount.set(c.citedId, (internalCiteCount.get(c.citedId) ?? 0) + 1);
  }

  const paperList = paperRows.map((p) => ({
    id: p.id,
    title: p.title ?? "(제목 미상)",
    internalCitations: internalCiteCount.get(p.id) ?? 0,
    worldCitations: p.citationCount ?? 0,
  }));

  const internalVals = paperList.map((p) => p.internalCitations);
  const worldVals = paperList.map((p) => p.worldCitations);
  const internalRanks = averageRanks(internalVals);
  const worldRanks = averageRanks(worldVals);

  const divergenceEntries: DivergenceEntry[] = paperList.map((p, i) => {
    const signed = worldRanks[i] - internalRanks[i]; // 양수=서재가 세계보다 높게 평가(internalRank 더 앞)
    return {
      paperId: p.id,
      title: p.title,
      internalCitations: p.internalCitations,
      worldCitations: p.worldCitations,
      divergence: Math.abs(signed),
      signed,
      direction: signed >= 0 ? "library" : "world",
    };
  });
  divergenceEntries.sort((a, b) => b.divergence - a.divergence); // |signed| 내림 정렬
  const divergenceTop = divergenceEntries.slice(0, 5);

  // ── intentProfile (paperId → methodology 비율) ──
  const intentsByPaper = new Map<string, { total: number; methodology: number }>();
  for (const r of receptionRows) {
    if (r.intent == null) continue;
    const cur = intentsByPaper.get(r.paperId) ?? { total: 0, methodology: 0 };
    cur.total += 1;
    if (r.intent === "methodology") cur.methodology += 1;
    intentsByPaper.set(r.paperId, cur);
  }
  const intentProfile = new Map<string, number>();
  for (const [paperId, { total, methodology }] of intentsByPaper) {
    if (total > 0) intentProfile.set(paperId, methodology / total);
  }

  // ── generationDepth (paperId → 발행연도 − median(citedYear)) ──
  const citedYearsByPaper = new Map<string, number[]>();
  for (const r of referenceRows) {
    if (r.citedYear == null) continue;
    const arr = citedYearsByPaper.get(r.paperId) ?? [];
    arr.push(r.citedYear);
    citedYearsByPaper.set(r.paperId, arr);
  }
  const generationDepth = new Map<string, number>();
  for (const p of paperRows) {
    if (!p.publicationDate) continue;
    const year = parseInt(p.publicationDate.slice(0, 4), 10);
    if (isNaN(year)) continue;
    const years = citedYearsByPaper.get(p.id);
    if (!years?.length) continue;
    generationDepth.set(p.id, year - median(years));
  }

  // ── stubTop (코퍼스 밖 참조 그룹 상위) ──
  const stubMap = new Map<
    string,
    { citedTitle: string | null; citedArxivId: string | null; pids: Set<string> }
  >();
  for (const r of referenceRows) {
    const s2InCorpus = r.citedS2Id != null && corpusS2.has(r.citedS2Id);
    const arxivInCorpus = r.citedArxivId != null && corpusArxiv.has(r.citedArxivId);
    if (s2InCorpus || arxivInCorpus) continue;
    const key = r.citedS2Id ?? r.citedArxivId ?? null;
    if (key == null) continue;
    if (!stubMap.has(key)) {
      stubMap.set(key, { citedTitle: r.citedTitle, citedArxivId: r.citedArxivId, pids: new Set() });
    }
    const entry = stubMap.get(key)!;
    entry.pids.add(r.paperId);
    if (entry.citedTitle == null && r.citedTitle != null) entry.citedTitle = r.citedTitle;
  }
  const stubTop: StubEntry[] = Array.from(stubMap.values())
    .map((e) => ({ citedTitle: e.citedTitle, citedArxivId: e.citedArxivId, citers: e.pids.size }))
    .sort((a, b) => b.citers - a.citers)
    .slice(0, 10);

  // ── pendingCitations (재검토 인박스 대기 = needsLlm 잔량) ──
  //   citations.status === "pending"(3층 퍼지 회색지대) 수. 전량 로드된 citationRows에서 집계.
  const pendingCitations = citationRows.filter((c) => c.status === "pending").length;

  return { yearHistogram, areaCounts, divergenceTop, intentProfile, generationDepth, stubTop, pendingCitations };
}
