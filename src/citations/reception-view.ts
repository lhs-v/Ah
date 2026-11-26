// 피인용 탭 뷰(07-17 사용자 — 구 "세상의 밑줄" 대체): paper_reception의 문장 단위 행을
// "인용 논문" 단위로 묶어 참고문헌 탭과 대칭인 목록을 만든다. §6.5 ① — 파생 저장 없음(조회 시 조인·그룹).

import { cmpStr } from "@/lib/cmp";
import { eq } from "drizzle-orm";
import { papers, paperReception } from "@/db/schema";
import type { Db } from "@/db/client";

export type ReceptionRow = {
  text: string;
  intent: string | null;
  isInfluential: boolean;
  citingTitle: string | null;
  citingS2Id: string | null;
  citingArxivId: string | null;
  url: string | null;
};

export type CitedByGroup = {
  title: string;
  s2Id: string | null;
  arxivId: string | null;
  url: string | null;
  isInfluential: boolean; // 그룹 내 하나라도 true면 true(S2 관계 판정)
  intents: string[];      // 중복 제거·null 제외
  sentences: string[];
  localId: string | null; // 서재에 있으면 그 논문 id(허브 링크)
};

/** 문장 행 → 인용 논문 그룹. 키 = s2Id > arxivId > 제목. 정렬 = 실사용 우선 → 문장 수 → 제목.
 *  corpus = 서재 매칭 인덱스(있으면 localId 연결). 순수 함수 — 테스트 대상. */
export function groupReception(
  rows: ReceptionRow[],
  corpus: { id: string; s2Id: string | null; arxivId: string | null }[],
): CitedByGroup[] {
  const byS2 = new Map(corpus.filter((p) => p.s2Id).map((p) => [p.s2Id!, p.id]));
  const byArxiv = new Map(corpus.filter((p) => p.arxivId).map((p) => [p.arxivId!, p.id]));
  const groups = new Map<string, CitedByGroup>();
  for (const r of rows) {
    const key = r.citingS2Id ?? r.citingArxivId ?? `t:${r.citingTitle ?? r.text}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        title: r.citingTitle ?? "(제목 미상)",
        s2Id: r.citingS2Id,
        arxivId: r.citingArxivId,
        url: r.url,
        isInfluential: false,
        intents: [],
        sentences: [],
        localId: (r.citingS2Id && byS2.get(r.citingS2Id)) || (r.citingArxivId && byArxiv.get(r.citingArxivId)) || null,
      };
      groups.set(key, g);
    }
    g.sentences.push(r.text);
    if (r.isInfluential) g.isInfluential = true;
    if (r.intent && !g.intents.includes(r.intent)) g.intents.push(r.intent);
    if (!g.url && r.url) g.url = r.url;
    if (!g.arxivId && r.citingArxivId) g.arxivId = r.citingArxivId;
  }
  return [...groups.values()].sort(
    (a, b) => Number(b.isInfluential) - Number(a.isInfluential) || b.sentences.length - a.sentences.length || cmpStr(a.title, b.title),
  );
}

/** 피인용 탭 한 벌 — 그룹 + 받은 시각(이 논문 문장들의 가장 늦은 created_at — 다시 받으면 통째로 갈아 끼우므로(harvest.ts) 마지막으로 받은 때). */
export type CitedByView = { groups: CitedByGroup[]; fetchedAt: Date | null };

/** 서버 로더 — 허브 피인용 탭이 소비. 문장 순서는 저장 순(대개 S2 영향력 우선 수집 순). */
export async function loadCitedBy(db: Db, paperId: string): Promise<CitedByView> {
  const rows = await db
    .select({
      text: paperReception.text,
      intent: paperReception.intent,
      isInfluential: paperReception.isInfluential,
      citingTitle: paperReception.citingTitle,
      citingS2Id: paperReception.citingS2Id,
      citingArxivId: paperReception.citingArxivId,
      url: paperReception.url,
      createdAt: paperReception.createdAt,
    })
    .from(paperReception)
    .where(eq(paperReception.paperId, paperId));
  if (rows.length === 0) return { groups: [], fetchedAt: null };
  const fetchedAt = new Date(Math.max(...rows.map((r) => r.createdAt.getTime())));
  const corpus = await db.select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId }).from(papers);
  return { groups: groupReception(rows as ReceptionRow[], corpus), fetchedAt };
}
