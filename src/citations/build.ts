import { and, eq, sql } from "drizzle-orm";
import { papers, paperReferences, citations, citationMentions, paperAuthors, authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { monthValue } from "@/graph/query2";
import { locateReferences, buildSectionMap, normalizeFingerprint } from "./structure";
import { detectCitation, type CorpusPaperKey } from "./detect";
import { collectMentions, entryExcerpt, type Mention } from "./markers";
import { profileCiting, buildMarkersFor } from "./mention-strategy";
import { decideTier, computeTriangleImplied, verdictApplies } from "./tier";

export type BuildReport = {
  auto: number;
  pending: number;
  skippedSameMonth: number;
  s2Only: number;
  removedStale: number;
  // §8 G2 전후 diff — 룰 변경의 파급을 rebuild가 스스로 보고한다(과탐 정규식의 조용한 오염 방지).
  tierChanged: number; // 기존 행 대비 tier가 바뀐 쌍
  gradeChanged: number; // 기존 행 대비 grade가 바뀐 쌍
  zeroMentionPairs: number; // 로컬 근거 쌍 중 멘션 0 (61.1% 실측의 추적 지표)
  // §8 형식 미인식 감지기 — 표기 스타일은 citing의 속성: 로컬 쌍 5+인데 전 쌍 멘션 0이면 미인식.
  unrecognizedStyle: string[];
};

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
  const report: BuildReport = {
    auto: 0, pending: 0, skippedSameMonth: 0, s2Only: 0, removedStale: 0,
    tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 0, unrecognizedStyle: [],
  };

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
  // +1 연도 창 차단용 색인: 같은 성의 y+1 논문이 코퍼스에 실존하면 그 키의 +1 창을 막는다
  // (GPT-1/GPT-2류 형제 오귀속 방지 — mention-strategy 플랜 §설계 1).
  const surnameYearSet = new Set(
    keys.filter((k) => k.firstAuthorSurname && k.year != null).map((k) => `${k.firstAuthorSurname}|${k.year}`),
  );

  // S2 references를 (citingId → citedPaperId) 매칭 맵으로 (신호 병합용)
  const refs = await db.select().from(paperReferences);
  const byS2 = new Map(rows.filter((p) => p.s2Id).map((p) => [p.s2Id!, p.id] as const));
  const byArxiv = new Map(rows.filter((p) => p.arxivId).map((p) => [p.arxivId!, p.id] as const));
  const s2Signal = new Map<string, { intents: string[]; influential: boolean }>();
  for (const r of refs) {
    const cited = (r.citedS2Id && byS2.get(r.citedS2Id)) || (r.citedArxivId && byArxiv.get(r.citedArxivId)) || null;
    if (!cited) continue;
    // W1-E24: 단수 intent 폴백 제거 — intents(배열)가 단일 원천(이행 완료).
    s2Signal.set(`${r.paperId}|${cited}`, { intents: r.intents ?? [], influential: r.isInfluential ?? false });
  }

  // 1패스: 신원 확정(로컬 탐지 ∪ S2 매칭) + 멘션 수집
  type Found = {
    citing: string; cited: string; origin: "local" | "s2" | "both"; certainty: "certain" | "probable";
    matchKey: string; mentions: Mention[]; excerpt?: string;
    // 3층 퍼지 매칭 근거(07-18 경로 A 대조 UI) — 성·연도·제목 토큰 비율을 승인 화면에 그대로.
    matchEvidence?: { surname: string; year: number; titleTokensHit: number; titleTokensTotal: number };
  };
  const found: Found[] = [];
  for (const citing of rows) {
    const t = citing.fullText ?? "";
    const refStart = t ? locateReferences(t) : null;
    const refsText = refStart != null ? t.slice(refStart) : "";
    const bodyText = refStart != null ? t.slice(0, refStart) : t;
    const map = buildSectionMap(bodyText);
    const profile = profileCiting(bodyText, refsText); // 스타일 프로파일 — citing당 1회(§8 R5)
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
      // 멘션(§8 v2): v1의 배타 분기(번호 성공 시 저자-연도 도달 불가 — Cosmos 전멸) 폐지 —
      // 프로파일이 고른 후보 마커 집합의 합집합으로 수집한다.
      // s2-origin 쌍도 수집(TÜLU 실측: 로컬 전멸·s2 14쌍이 멘션 0으로 남던 사각) — 단
      // refs 분리 성공(refStart)일 때만: 미분리 본문은 서지 항목이 문장으로 새는 과탐 경로다.
      let mentions: Mention[] = [];
      if (bodyText && refStart != null && (local.hit || s2)) {
        const markers = buildMarkersFor(profile, refsText, {
          titleFp: normalizeFingerprint(key.title),
          surname: key.firstAuthorSurname,
          year: key.year,
          blockPlusOne:
            key.firstAuthorSurname != null && key.year != null &&
            surnameYearSet.has(`${key.firstAuthorSurname}|${key.year + 1}`),
        });
        if (markers.length > 0) mentions = collectMentions(bodyText, map, markers, { maxRefNumber: profile.maxRefNumber });
      }
      // 제안 큐 증거(§2.2): detect가 준 매칭 성 위치(local.at) 기준 — 항목 경계 발췌(07-18 사용자:
      // 고정 창이 이웃 항목 [73]·[74]를 같이 보여줘 혼란). 번호 토큰 포함 절단은 entryExcerpt가 담당.
      let excerpt: string | undefined;
      if (local.hit && local.certainty === "probable" && refsText && local.at != null) {
        excerpt = entryExcerpt(refsText, local.at);
      }
      found.push({
        citing: citing.id, cited: key.id,
        origin: local.hit && s2 ? "both" : local.hit ? "local" : "s2",
        // 07-18 그룹 7(b): 로컬 퍼지라도 S2가 같은 쌍을 ID로 독립 해소했으면 신원은 교차 확인됨 —
        // certain 승격(사람 큐 불필요). S2-only는 원래 ID 기반 certain.
        certainty: local.hit ? (local.certainty === "probable" && s2 ? "certain" : local.certainty) : "certain",
        matchKey: local.hit ? local.key : "s2",
        mentions,
        excerpt,
        matchEvidence: local.hit && local.key === "fuzzy" ? local.evidence : undefined,
      });
      if (!local.hit && s2) report.s2Only++;
    }
  }

  // 2패스 준비: 기존 행 스냅숏 — 사용자 판정·llmJudged·G2 diff의 공통 기반.
  const existing = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId, status: citations.status, signals: citations.signals, tier: citations.tier, grade: citations.grade })
    .from(citations);
  const prevOf = new Map<string, (typeof existing)[number]>(existing.map((e) => [`${e.citingId}|${e.citedId}`, e])); // §8 G2 diff 기반
  // 사용자 판정 분리(07-18 리뷰): rejected=영구 억제(완전 스킵), approved=신원만 불변 —
  // 멘션·tier는 파생 증거·신호라 재수집·재산정한다(§2.2 "신원 존중"은 판정 존중이지 증거 동결이 아님).
  const rejectedSet = new Set(existing.filter((e) => e.status === "rejected").map((e) => `${e.citingId}|${e.citedId}`));
  const approvedSet = new Set(existing.filter((e) => e.status === "approved").map((e) => `${e.citingId}|${e.citedId}`));
  // llmJudged 행: tier 보존 기준은 "컬럼" 값(07-18 리뷰 — signals.llmTier는 미적용(promoted) 판정일 수
  // 있어 폴백으로 쓰면 안 됨. 적용 여부는 needsLlm===false로 판별).
  type LlmPrev = { signals: Record<string, unknown>; status: "auto" | "pending"; columnTier: "load" | "nominal" };
  const llmJudgedRows = new Map<string, LlmPrev>();
  for (const e of existing) {
    if (e.status !== "auto" && e.status !== "pending") continue;
    const esig = e.signals as Record<string, unknown> | null;
    if (esig?.llmJudged !== true) continue;
    llmJudgedRows.set(`${e.citingId}|${e.citedId}`, {
      signals: esig,
      status: e.status as "auto" | "pending",
      columnTier: e.tier as "load" | "nominal",
    });
  }

  // §8 형식 미인식 감지기 + 멘션 0 집계 — 거절 쌍 제외(수렴 가능한 지표로, 07-18 리뷰).
  const titleOfRow = new Map(rows.map((p) => [p.id, p.title ?? "(무제)"] as const));
  const perCiting = new Map<string, { n: number; withMention: number }>();
  for (const f of found) {
    if (f.origin === "s2") continue; // 로컬 근거 쌍만 — 지표 정의 일관(§8 61.1% 실측과 동일 모수)
    if (rejectedSet.has(`${f.citing}|${f.cited}`)) continue;
    const st = perCiting.get(f.citing) ?? { n: 0, withMention: 0 };
    st.n++;
    if (f.mentions.length > 0) st.withMention++;
    else report.zeroMentionPairs++;
    perCiting.set(f.citing, st);
  }
  for (const [cid, st] of perCiting) {
    if (st.n >= 5 && st.withMention === 0) report.unrecognizedStyle.push(titleOfRow.get(cid) ?? cid);
  }

  // 2패스: 삼각형 → 티어 → upsert (사용자 판정 존중)
  const tri = computeTriangleImplied(found.map((f) => [f.citing, f.cited] as [string, string]));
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
    // 사용자 판정 경합 가드(07-18 리뷰 — 동시성 창): 스냅숏이 낡아도 DB 레벨에서
    // 자동 경로가 approved/rejected 행을 덮지 못한다(rebuild 중 병주하는 승인·거절 보호).
    const notUserDecided = sql`${citations.status} not in ('approved', 'rejected')`;
    const writeMentions = async (f: Found) => {
      await tx.delete(citationMentions).where(and(eq(citationMentions.citingId, f.citing), eq(citationMentions.citedId, f.cited)));
      if (f.mentions.length > 0) {
        await tx.insert(citationMentions).values(f.mentions.map((m) => ({ citingId: f.citing, citedId: f.cited, ord: m.ord, sentence: m.sentence.slice(0, 2000), section: m.section })));
      }
    };
    const countDiff = (pk: string, tier: string, grade: number) => {
      const before = prevOf.get(pk);
      if (!before) return; // 신규 쌍은 diff 아님
      if (before.tier !== tier) report.tierChanged++;
      if (before.grade !== grade) report.gradeChanged++;
    };

    for (const f of found) {
      const pk = `${f.citing}|${f.cited}`;
      if (rejectedSet.has(pk)) continue; // 거절 영구 억제 (§2.2)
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

      if (approvedSet.has(pk)) {
        // 승인 = 신원 확정(status 불변). 성격(tier·grade)·증거(멘션)는 신호가 계속 결정하되,
        // 사용자 성격 확정(signals.userTier — 07-18 결정 2형)은 최상 판단(§6.5 ③): 신호보다 우선.
        const prevSig = (prevOf.get(pk)?.signals ?? {}) as Record<string, unknown>;
        const userTier = prevSig.userTier === "load" || prevSig.userTier === "nominal" ? (prevSig.userTier as "load" | "nominal") : null;
        const signals: Record<string, unknown> = { ...tierIn, matchKey: f.matchKey, needsLlm: false };
        if (userTier) signals.userTier = userTier;
        for (const k of ["llmJudged", "llmTier", "llmConfidence"] as const) {
          if (prevSig[k] !== undefined) signals[k] = prevSig[k]; // 판정 이력 보존
        }
        await tx
          .update(citations)
          .set({ tier: userTier ?? t.tier, grade: t.grade, signals, origin: f.origin })
          .where(and(eq(citations.citingId, f.citing), eq(citations.citedId, f.cited), sql`${citations.status} = 'approved'`));
        countDiff(pk, userTier ?? t.tier, t.grade);
        await writeMentions(f);
        continue;
      }

      const prev = llmJudgedRows.get(pk);
      if (prev && t.grade === 0 && t.needsLlm) {
        // §8 G3(보존 절반): 신호 진공(규칙이 명목도 확정 못 함)이면 judge 판정 보존 — tier는 "적용된" 판정의
        // llmTier, 미적용(promoted)이면 기존 컬럼 값(07-18 리뷰: 신호 성립→진공 회귀 시 컬럼 동결 부정합 해소).
        // 규칙이 명목을 확정하면(t.needsLlm=false — 2026-09-24 background·intro/related 갈래) 아래 "신호 우선" 분기로 간다.
        // 적용 여부는 저장된 needsLlm===false **또는 현행 적용 규칙**(verdictApplies): 규칙이 바뀌면 옛 promoted 행도
        // 같은 규칙으로 되읽어 pending 승격을 거둔다(2026-09-24 nominal 판정 확신 무관 적용 — 인박스 46행 회수).
        const wasApplied = prev.signals.needsLlm === false;
        const llmTier = prev.signals.llmTier === "load" || prev.signals.llmTier === "nominal" ? (prev.signals.llmTier as "load" | "nominal") : null;
        const llmConf = typeof prev.signals.llmConfidence === "number" ? prev.signals.llmConfidence : NaN;
        const applied = wasApplied || (llmTier != null && verdictApplies({ tier: llmTier, confidence: llmConf }));
        const tierOut = applied && llmTier ? llmTier : prev.columnTier;
        // 신원이 probable로 약해졌으면 pending으로 — 신원 미확정이 auto로 남지 않게(07-18 리뷰). 새로 적용되는 판정은 auto 복귀.
        const statusOut = f.certainty === "probable" ? "pending" : applied && !wasApplied ? "auto" : prev.status;
        const mergedSignals: Record<string, unknown> = {
          ...prev.signals, // llmJudged·llmTier·llmConfidence·needsLlm 등 보존
          matchKey: f.matchKey,
          sections,
          mentionCount: f.mentions.length,
          influential: tierIn.influential,
          intents: tierIn.intents,
          triangleImplied: tierIn.triangleImplied,
        };
        if (applied) mergedSignals.needsLlm = false; // 현행 규칙으로 적용된 판정은 회색지대 해소
        // 대조 재료(excerpt·matchEvidence)는 인박스 노출 상태에 정합(07-18 리뷰):
        // pending이면 신선한 값으로 갱신, auto면 제거(낡은 근거 화석 방지).
        if (statusOut === "pending") {
          if (f.excerpt != null) mergedSignals.excerpt = f.excerpt;
          if (f.matchEvidence) mergedSignals.matchEvidence = f.matchEvidence;
        } else {
          delete mergedSignals.excerpt;
          delete mergedSignals.matchEvidence;
        }
        await tx
          .insert(citations)
          .values({ citingId: f.citing, citedId: f.cited, tier: tierOut, grade: 0, signals: mergedSignals, origin: f.origin, status: statusOut })
          .onConflictDoUpdate({
            target: [citations.citingId, citations.citedId],
            // decidedAt: null — auto/pending은 정의상 미판정. 사용자 판정 후 rebuild가 pending으로
            // 되돌릴 때 decided_at 잔존이 "pending인데 decided" 모순을 남기던 것(07-19 점검) 근본 차단.
            // setWhere(notUserDecided)가 approved/rejected는 보호하므로 사용자 판정은 안 덮인다.
            set: { tier: tierOut, grade: 0, signals: mergedSignals, origin: f.origin, status: statusOut, decidedAt: null },
            setWhere: notUserDecided,
          });
        countDiff(pk, tierOut, 0);
        await writeMentions(f);
        if (statusOut === "auto") report.auto++; else report.pending++;
        continue;
      }

      // §8 G3(우선 절반): 신호 성립(grade≥1)이면 llmJudged보다 신호 우선 —
      // llmJudged는 "신호 부재 시의 보조 판정"이라 전제가 사라지면 실효(판정은 이력 키로만 보존).
      // status는 certainty가 결정 — 신원 미확정(fuzzy pending)은 신호가 성립해도 pending 유지(신원≠성격).
      const status = f.certainty === "certain" ? "auto" : "pending";
      const signals: Record<string, unknown> = { ...tierIn, matchKey: f.matchKey, needsLlm: t.needsLlm };
      if (prev) {
        signals.llmJudged = true;
        signals.llmTier = prev.signals.llmTier;
        signals.llmConfidence = prev.signals.llmConfidence;
        signals.needsLlm = false; // 신호가 회색지대를 해소했다
      }
      // probable(pending)일 때만 excerpt·매칭 근거 포함 — auto는 인박스 불필요
      if (status === "pending" && f.excerpt != null) signals.excerpt = f.excerpt;
      if (status === "pending" && f.matchEvidence) signals.matchEvidence = f.matchEvidence;
      await tx
        .insert(citations)
        .values({
          citingId: f.citing, citedId: f.cited, tier: t.tier, grade: t.grade,
          signals,
          origin: f.origin, status,
        })
        .onConflictDoUpdate({
          target: [citations.citingId, citations.citedId],
          // decidedAt: null — auto/pending은 미판정(위 G3 분기와 동일 정합, 07-19 점검).
          set: { tier: t.tier, grade: t.grade, signals, origin: f.origin, status, decidedAt: null },
          setWhere: notUserDecided,
        });
      countDiff(pk, t.tier, t.grade);
      await writeMentions(f);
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
