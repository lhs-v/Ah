import { and, eq } from "drizzle-orm";
import { papers, paperReferences, citations, citationMentions, paperAuthors, authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { monthValue } from "@/graph/query2";
import { locateReferences, buildSectionMap, normalizeFingerprint } from "./structure";
import { detectCitation, type CorpusPaperKey } from "./detect";
import { findNumericRefNumber, numericMarkerRegex, authorYearRegex, collectMentions, type Mention } from "./markers";
import { decideTier, computeTriangleImplied } from "./tier";

export type BuildReport = { auto: number; pending: number; skippedSameMonth: number; s2Only: number; removedStale: number };

// 소문자 입자(귀족·전치사 접두 성분): 이것들이 성 토큰 앞에 연속으로 붙으면 성의 일부다.
const SURNAME_PARTICLES = new Set(["van", "von", "de", "der", "den", "del", "da", "di", "la", "le"]);

/** 1저자 표시명에서 성을 도출한다(마커 매핑 리콜용, 인계 1). 순수·export.
 * 규칙: 마지막 토큰부터 역방향으로, 소문자 입자(van|von|de|…)가 연속으로 선행하면 그 입자들까지 포함해 공백 조인.
 * 예: "Laurens van der Maaten"→"van der Maaten", "Ilya Sutskever"→"Sutskever", "I. Sutskever"→"Sutskever".
 * (detect의 hasSurname은 normalizeFingerprint를 거치므로 "vandermaaten" ⊂ refsFp로 일관 동작.) */
export function surnameFromName(name: string): string | null {
  const toks = name.trim().split(/\s+/).filter(Boolean);
  if (toks.length === 0) return null;
  let i = toks.length - 1; // 성 본체(마지막 토큰)
  while (i - 1 >= 0 && SURNAME_PARTICLES.has(toks[i - 1].toLowerCase())) i--; // 선행 입자들을 흡수
  return toks.slice(i).join(" ");
}

/** 코퍼스 전 쌍 인용 재구축 (§2.8). LLM 0콜·S2 0콜(신호는 저장분 사용).
 * idempotent: approved/rejected는 신원 불변(사용자 판정 존중), auto/pending은 신호·티어 갱신. */
export async function buildCitationsForCorpus(db: Db): Promise<BuildReport> {
  const rows = await db
    .select({ id: papers.id, title: papers.title, arxivId: papers.arxivId, s2Id: papers.s2Id, pub: papers.publicationDate, fullText: papers.fullText })
    .from(papers);
  const report: BuildReport = { auto: 0, pending: 0, skippedSameMonth: 0, s2Only: 0, removedStale: 0 };

  // 1저자 성: paper_authors position=0 — 한 번에 로드
  const fa = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.position, 0));
  const surnameOf = new Map(fa.map((r) => [r.paperId, surnameFromName(r.name)] as const));

  const keys: CorpusPaperKey[] = rows.map((p) => ({
    id: p.id,
    title: p.title ?? "",
    arxivId: p.arxivId,
    firstAuthorSurname: surnameOf.get(p.id) ?? null,
    year: p.pub && /^\d{4}/.test(p.pub) ? parseInt(p.pub.slice(0, 4), 10) : null,
  }));
  const tOf = new Map(rows.map((p) => [p.id, monthValue(p.pub)] as const));

  // S2 references를 (citingId → citedPaperId) 매칭 맵으로 (신호 병합용)
  const refs = await db.select().from(paperReferences);
  const byS2 = new Map(rows.filter((p) => p.s2Id).map((p) => [p.s2Id!, p.id] as const));
  const byArxiv = new Map(rows.filter((p) => p.arxivId).map((p) => [p.arxivId!, p.id] as const));
  const s2Signal = new Map<string, { intents: string[]; influential: boolean }>();
  for (const r of refs) {
    const cited = (r.citedS2Id && byS2.get(r.citedS2Id)) || (r.citedArxivId && byArxiv.get(r.citedArxivId)) || null;
    if (!cited) continue;
    s2Signal.set(`${r.paperId}|${cited}`, { intents: r.intents ?? (r.intent ? [r.intent] : []), influential: r.isInfluential ?? false });
  }

  // 1패스: 신원 확정(로컬 탐지 ∪ S2 매칭) + 멘션 수집
  type Found = { citing: string; cited: string; origin: "local" | "s2" | "both"; certainty: "certain" | "probable"; matchKey: string; mentions: Mention[]; excerpt?: string };
  const found: Found[] = [];
  for (const citing of rows) {
    const t = citing.fullText ?? "";
    const refStart = t ? locateReferences(t) : null;
    const refsText = refStart != null ? t.slice(refStart) : "";
    const bodyText = refStart != null ? t.slice(0, refStart) : t;
    const map = buildSectionMap(bodyText);
    // refsFp 1회 선계산 주입 (인계 2 — detect가 3번째 인자 소비, 내심 반복 정규화 제거)
    const refsFp = refsText ? normalizeFingerprint(refsText) : "";
    const tC = tOf.get(citing.id);
    for (const key of keys) {
      // self-pair 불가 — key.id===citing.id 스킵 + 아래 시간 게이트가 차단, tier의 triangle이 이를 전제
      if (key.id === citing.id) continue;
      const tD = tOf.get(key.id);
      // 방향 원칙: 인용자(신) > 피인용(구). 동월·무날짜는 제외 (§2.1)
      if (tC == null || tD == null || tC <= tD) {
        if (tC != null && tD != null && tC === tD && refsText && detectCitation(key, refsText, refsFp).hit) report.skippedSameMonth++;
        continue;
      }
      const local = refsText ? detectCitation(key, refsText, refsFp) : ({ hit: false } as const);
      const s2 = s2Signal.has(`${citing.id}|${key.id}`);
      if (!local.hit && !s2) continue;
      // 멘션: 번호식 항목 번호 → 마커, 실패 시 저자-연도 역탐지 (§2.3, 인계 6)
      let mentions: Mention[] = [];
      if (local.hit && bodyText) {
        const fp = normalizeFingerprint(key.title);
        const num = refsText ? findNumericRefNumber(refsText, fp) : null;
        const marker = num != null ? numericMarkerRegex(num)
          : key.firstAuthorSurname && key.year ? authorYearRegex(key.firstAuthorSurname, key.year) : null;
        if (marker) mentions = collectMentions(bodyText, map, marker);
      }
      // 제안 큐 증거(§2.2): detect가 준 매칭 성 위치(local.at) 기준 발췌 — 정확히 매칭된 항목을 보여준다.
      // 성 뒤에 제목이 오는 항목 구조에 맞춰 앞 100·뒤 300 비대칭(§S-2). indexOf 첫등장 앵커의 오정렬 제거.
      let excerpt: string | undefined;
      if (local.hit && local.certainty === "probable" && refsText && local.at != null) {
        const at = local.at;
        excerpt = refsText.slice(Math.max(0, at - 100), at + 300).replace(/\s+/g, " ").trim();
      }
      found.push({
        citing: citing.id, cited: key.id,
        origin: local.hit && s2 ? "both" : local.hit ? "local" : "s2",
        certainty: local.hit ? local.certainty : "certain", // S2 매칭은 ID 기반 — certain
        matchKey: local.hit ? local.key : "s2",
        mentions,
        excerpt,
      });
      if (!local.hit && s2) report.s2Only++;
    }
  }

  // 2패스: 삼각형 → 티어 → upsert (사용자 판정 존중)
  const tri = computeTriangleImplied(found.map((f) => [f.citing, f.cited] as [string, string]));
  const existing = await db.select({ citingId: citations.citingId, citedId: citations.citedId, status: citations.status, signals: citations.signals }).from(citations);
  const decided = new Set(
    existing
      .filter((e) => {
        if (e.status === "approved" || e.status === "rejected") return true;
        // llmJudged=true인 auto/pending 행: judge가 확정한 것이므로 tier·needsLlm·status를 덮지 않는다.
        if (e.status === "auto" || e.status === "pending") {
          const sig = e.signals as Record<string, unknown> | null;
          if (sig?.llmJudged === true) return true;
        }
        return false;
      })
      .map((e) => `${e.citingId}|${e.citedId}`),
  );
  // llmJudged 행의 기존 signals·status 보존 맵 (grade·matchKey 등 재계산 신호만 갱신 시 병합 기반)
  const llmJudgedRows = new Map<string, { signals: Record<string, unknown>; status: "auto" | "pending"; tier: string; grade: number }>(
    existing
      .filter((e) => {
        if (e.status === "auto" || e.status === "pending") {
          const sig = e.signals as Record<string, unknown> | null;
          return sig?.llmJudged === true;
        }
        return false;
      })
      .map((e) => {
        const sig = e.signals as Record<string, unknown>;
        return [`${e.citingId}|${e.citedId}`, {
          signals: sig,
          status: e.status as "auto" | "pending",
          tier: (sig.llmTier ?? sig.tier ?? "nominal") as string,
          grade: (sig.grade ?? 0) as number,
        }] as const;
      }),
  );
  const foundSet = new Set(found.map((f) => `${f.citing}|${f.cited}`));
  // 스테일 = 지난번 auto/pending인데 이번 found에 없는 쌍(§2.8 재구축 시멘틱). approved/rejected는 제외(사용자 판정 존중).
  // llmJudged 행도 스테일에서 제외 — 재발견 안 돼도 judge 확정은 보존한다.
  const stale = existing.filter((e) => {
    if (e.status !== "auto" && e.status !== "pending") return false;
    if (foundSet.has(`${e.citingId}|${e.citedId}`)) return false;
    const sig = e.signals as Record<string, unknown> | null;
    if (sig?.llmJudged === true) return false; // llmJudged 확정 행은 스테일 제외
    return true;
  });

  // 전량 원자성 — 부분 커밋이 티어·멘션 어긋남을 만들지 않게(리포 tx 관례: edges·dedupe·decide)
  await db.transaction(async (tx) => {
    for (const f of found) {
      const pk = `${f.citing}|${f.cited}`;
      if (decided.has(pk)) {
        // llmJudged 확정 행: grade·matchKey 등 재계산 신호만 갱신(tier·needsLlm·status·llm* 키 보존).
        const prev = llmJudgedRows.get(pk);
        if (prev) {
          const sig2 = s2Signal.get(pk);
          const sections = [...new Set(f.mentions.map((m) => m.section))];
          const mergedSignals: Record<string, unknown> = {
            ...prev.signals, // llmJudged·llmTier·llmConfidence·needsLlm 등 보존
            // 재계산 신호만 갱신
            matchKey: f.matchKey,
            sections,
            mentionCount: f.mentions.length,
            influential: sig2?.influential ?? (prev.signals.influential ?? false),
            intents: sig2?.intents ?? (prev.signals.intents ?? []),
          };
          await tx
            .insert(citations)
            .values({
              citingId: f.citing, citedId: f.cited,
              tier: prev.tier as "load" | "nominal",
              grade: prev.grade,
              signals: mergedSignals,
              origin: f.origin,
              status: prev.status,
            })
            .onConflictDoUpdate({
              target: [citations.citingId, citations.citedId],
              set: { signals: mergedSignals, origin: f.origin },
            });
          // 멘션 갱신(재계산 신호 반영)
          await tx.delete(citationMentions).where(and(eq(citationMentions.citingId, f.citing), eq(citationMentions.citedId, f.cited)));
          if (f.mentions.length > 0) {
            await tx.insert(citationMentions).values(f.mentions.map((m) => ({ citingId: f.citing, citedId: f.cited, ord: m.ord, sentence: m.sentence.slice(0, 2000), section: m.section })));
          }
        }
        continue; // 거절 영구 억제·승인 신원 불변 (§2.2)
      }
      const sig = s2Signal.get(pk);
      const sections = [...new Set(f.mentions.map((m) => m.section))];
      const tierIn = {
        influential: sig?.influential ?? false,
        intents: sig?.intents ?? [],
        mentionCount: f.mentions.length,
        sections,
        triangleImplied: tri.has(pk),
      };
      const t = decideTier(tierIn);
      const status = f.certainty === "certain" ? "auto" : "pending";
      // probable(pending)일 때만 excerpt 포함 — auto는 인박스 불필요
      const signals: Record<string, unknown> = { ...tierIn, matchKey: f.matchKey, needsLlm: t.needsLlm };
      if (status === "pending" && f.excerpt != null) signals.excerpt = f.excerpt;
      await tx
        .insert(citations)
        .values({
          citingId: f.citing, citedId: f.cited, tier: t.tier, grade: t.grade,
          signals,
          origin: f.origin, status,
        })
        .onConflictDoUpdate({
          target: [citations.citingId, citations.citedId],
          set: { tier: t.tier, grade: t.grade, signals, origin: f.origin, status },
        });
      await tx.delete(citationMentions).where(and(eq(citationMentions.citingId, f.citing), eq(citationMentions.citedId, f.cited)));
      if (f.mentions.length > 0) {
        await tx.insert(citationMentions).values(f.mentions.map((m) => ({ citingId: f.citing, citedId: f.cited, ord: m.ord, sentence: m.sentence.slice(0, 2000), section: m.section })));
      }
      if (status === "auto") report.auto++; else report.pending++;
    }
    // 스테일 정리: 재발견되지 않은 auto/pending 행과 그 멘션을 제거해 재구축을 완결한다(§2.8·S-3).
    for (const s of stale) {
      const w = and(eq(citations.citingId, s.citingId), eq(citations.citedId, s.citedId));
      await tx.delete(citationMentions).where(and(eq(citationMentions.citingId, s.citingId), eq(citationMentions.citedId, s.citedId)));
      await tx.delete(citations).where(w);
      report.removedStale++;
    }
  });
  return report;
}
