import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { embeddings, paperRepos, paperMethods, methods } from "@/db/schema";
import { eq } from "drizzle-orm";
import { clusterLayout } from "@/graph/singularity";
import { loadPaperAnchors } from "@/anchors/load";
import { anchorClusterPayload } from "@/graph/anchor-cluster";

export const dynamic = "force-dynamic";

/** 군집 모드 사전 배치(E-2 §1.6 Task 9) — 임베딩(1.18MB, 서버 상주)으로 PCA 2성분을 계산해
 * 좌표 Map만 반환(≈96 엔트리, 경량). 임베딩 원본을 클라에 싣지 않는 최소 API.
 * 이웃 끌림 신호: repoKeys 교집합 + 공유 메서드(개념) — 코사인 상위는 PCA 축이 이미 반영.
 * 클라는 군집 모드 진입 시(graph마다) 1회 fetch해 lerp 목표 좌표로 사용.
 * 앵커 묶음(§3): 재료 있는 앵커가 ≥1이면 극점 배치(anchorClusterPayload)와 극점 라벨(poles)을, 아니면 현행 PCA와 poles []. */
export async function GET() {
  const anchored = anchorClusterPayload(await loadPaperAnchors(db));
  if (anchored) return NextResponse.json({ pos: Object.fromEntries(anchored.pos), poles: anchored.poles });
  const [embRows, repoRows, methodRows] = await Promise.all([
    db.select({ paperId: embeddings.paperId, vector: embeddings.vector }).from(embeddings),
    db.select({ paperId: paperRepos.paperId, owner: paperRepos.owner, name: paperRepos.name }).from(paperRepos),
    db.select({ paperId: paperMethods.paperId, slug: methods.slug })
      .from(paperMethods).innerJoin(methods, eq(paperMethods.methodId, methods.id)),
  ]);

  const embMap = new Map<string, number[]>();
  for (const r of embRows) if (Array.isArray(r.vector) && r.vector.length > 0) embMap.set(r.paperId, r.vector);

  // repoKey → 보유 논문. 공유 시 서로 이웃.
  const papersByRepo = new Map<string, Set<string>>();
  for (const r of repoRows) {
    if (!r.owner || !r.name) continue;
    const key = `${r.owner}/${r.name}`;
    const s = papersByRepo.get(key) ?? new Set<string>();
    s.add(r.paperId);
    papersByRepo.set(key, s);
  }
  // methodSlug → 보유 논문(다수 공유 메서드는 노이즈 → 5편 이하만 이웃 신호로).
  const papersByMethod = new Map<string, Set<string>>();
  for (const r of methodRows) {
    if (!r.slug) continue;
    const s = papersByMethod.get(r.slug) ?? new Set<string>();
    s.add(r.paperId);
    papersByMethod.set(r.slug, s);
  }

  const neighbors = new Map<string, Set<string>>();
  const link = (groups: Map<string, Set<string>>, maxGroup: number) => {
    for (const set of groups.values()) {
      if (set.size < 2 || set.size > maxGroup) continue; // 과대 그룹은 끌림 신호 제외(전체 붕괴 방지)
      const ids = [...set];
      for (const a of ids) {
        const na = neighbors.get(a) ?? new Set<string>();
        for (const b of ids) if (a !== b) na.add(b);
        neighbors.set(a, na);
      }
    }
  };
  link(papersByRepo, Infinity); // 레포 공유는 강신호(그룹 작음)
  link(papersByMethod, 6);      // 메서드 공유는 소그룹만(범용 메서드 배제)

  const neighborList = new Map<string, string[]>();
  for (const [id, set] of neighbors) neighborList.set(id, [...set]);

  const pos = clusterLayout(embMap, neighborList);
  return NextResponse.json({ pos: Object.fromEntries(pos), poles: [] });
}
