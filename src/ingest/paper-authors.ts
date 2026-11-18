/**
 * 논문 저자 행 전량 교체(기관 스펙 §15.1) — S2 저자 목록이 들어오는 세 자리가 이 함수 하나로 paper_authors를 갈아 끼운다:
 * 인입 metadata 스텝(steps.ts) · S2 재수확(harvest.ts harvestPaper) · 폴백 S2 채움의 pdf_only 갈래(harvest.ts fillS2ForFallbackPapers).
 * 저자 id는 호출자가 resolveAuthor로 풀어 넘긴다(정체성 해소는 여기 몫이 아니다).
 *
 * paper_authors.affiliations/affiliation = 그 논문 **첫 쪽에 그 저자로 적힌** 소속이고, 쓰는 곳은 소속 읽기 잡(`affiliations`)·이행 백필뿐이다.
 * S2 authors[].affiliations는 저자 **레코드** 값(저자가 프로필에 적은 것 — 날짜 없음)이라 그 저자의 모든 논문에 같은 문자열이 붙는다
 * (§14 원인 — 2016년 Google 논문에 Stanford가 섞였다). 그래서 여기서는 그 칸에 S2 문자열을 쓰지 않는다.
 *   ① 소속은 같은 저자 id의 지난 값을 그대로 옮긴다(자리가 바뀌어도) · 새 저자는 null·[](읽기 잡이 채운다).
 *   ② 위치 → 저자가 지난번과 다르면 읽기 원본(papers.printed_affiliations)을 비운다 — 원본의 authorPositions가 더는 이 목록을
 *      가리키지 않으니 읽기 잡이 다시 읽는다.
 *   ③ S2 문자열은 authors.s2_affiliations가 빈 저자에게만, 그리고 그 저자 행의 S2 id가 이번 응답의 S2 저자 id와 **같을 때만** 채운다(표시만 —
 *      authors 잡 대상(Top ∪ 서재 3편+)은 그 잡이 프로필 값으로 덮는다). S2 id 조건의 이유: 정체성 교정(검증기 corrected·사람 setS2) 뒤에도
 *      S2 논문 응답은 옛(틀린) S2 id를 주고 resolveAuthor는 s2_id_aliases로 그 id를 교정된 행에 잇는데, 교정은 남의 프로필 값을 일부러
 *      비운다(api/authors/[id]/identity/logic.ts·verify/author/apply.ts — s2_affiliations []). 이 응답의 문자열은 옛 id 주인의 레코드라 채우면
 *      그 비움을 되돌린다. S2 id가 없는 저자(이름만 온 S2 항목)도 같은 이유로 채우지 않는다 — 그 레코드가 이 행의 것인지 알 수 없다.
 *      문장은 CHUNK행마다 하나(update … from (values …)) — 저자 천여 명 보고서(Gemini 1,343행)에서 행마다 한 문장을 돌지 않는다.
 *   ④ 그 자리의 이름·S2 저자 id(listed_name·listed_s2_author_id — 저자 스펙 §17.1)를 넣을 때마다 쓴다 — 그 논문이 그 자리에 적은 이름이 다른 표기의
 *      원천이다. 끝에 이 논문의 저자(지난 행 ∪ 이번 행) 전부의 다른 표기 캐시를 다시 맞춘다(src/authors/aliases.ts — 같은 S2 id가 다른 표기로 와도
 *      여기서 aliases에 덧붙이지 않는다).
 * 한 트랜잭션이다 — 호출자가 이미 트랜잭션 안이면 drizzle이 savepoint로 감싼다. 첫 문장은 논문 행 잠금이다(papers → paper_authors 순 —
 * 소속 읽기 적용 institutions/printed.ts applyPrintedRead와 같은 순서라 웹 인입 워커와 데몬이 서로를 기다리며 막히지 않고, 적용은 잠근 뒤
 * 저자 목록을 다시 대조하므로 그 사이 교체를 놓치지 않는다).
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { paperAuthors, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { refreshAuthorAliases } from "@/authors/aliases";

/** 저자 한 자리 — authorId = resolveAuthor가 돌려준 authors.id · s2AuthorId = 이 S2 항목의 저자 id(S2 authors[].authorId — 이름만 온 항목은
 *  null) · s2Affiliations = S2 authors[].affiliations(정리된 값 — semantic-scholar.ts) · listedName = 이 S2 항목의 이름 그대로(그 논문의 그 자리 표기). */
export type AuthorRowInput = { authorId: string; s2AuthorId: string | null; s2Affiliations: string[]; listedName: string };

/** 이 크기씩 나눠 넣는다 — 매개변수 상한 안(저자가 천 명을 넘는 보고서가 있다 — Gemini 1,343명). 행 삽입·S2 문자열 채움이 같은 크기를 쓴다. */
const CHUNK = 500;

/**
 * 같은 목록에 같은 저자(같은 authors.id)가 두 번 오면 첫 자리만 남는다 — 종전 행별 onConflictDoNothing과 같은 결과라 위치에 빈 번호가
 * 생긴다(11-15 실DB: Gemini·Qwen3-VL·DeepSeek-V3 같은 대형 보고서 8편). 위치 비교도 이 "남는 행"끼리 한다 — 목록 그대로 비교하면 그런
 * 논문이 재수확마다 바뀐 것으로 읽혀 읽기 원본이 매번 비워진다.
 * sequenceChanged = 지난 행이 있었고 위치 → 저자가 달라졌다. 지난 행이 0이었으면 false지만 읽기 원본은 그때도 비운다 — 저자 없이 읽은
 * 원본(pdf_only, 또는 metadata가 끝나기 전 — needs_review — 에 읽힌 논문)에는 저자 위치가 하나도 없어, 저자가 생긴 뒤에도 두면 저자별
 * 소속이 영영 비기 때문이다.
 */
export async function replacePaperAuthors(db: Db, paperId: string, rows: AuthorRowInput[]): Promise<{ sequenceChanged: boolean }> {
  return db.transaction(async (tx) => {
    await tx.select({ id: papers.id }).from(papers).where(eq(papers.id, paperId)).for("update"); // 논문 행 잠금(머리주석)
    const existing = await tx
      .select({
        authorId: paperAuthors.authorId, position: paperAuthors.position,
        affiliation: paperAuthors.affiliation, affiliations: paperAuthors.affiliations,
      })
      .from(paperAuthors)
      .where(eq(paperAuthors.paperId, paperId))
      .orderBy(paperAuthors.position);
    const carry = new Map(existing.map((r) => [r.authorId, { affiliation: r.affiliation, affiliations: r.affiliations }] as const));

    // 남는 행 — 같은 저자의 둘째 자리부터 버리고 위치는 목록의 번호 그대로.
    const seen = new Set<string>();
    const kept: (AuthorRowInput & { position: number })[] = [];
    rows.forEach((r, i) => {
      if (seen.has(r.authorId)) {
        // 같은 행으로 풀린 두 자리 — S2 id까지 다르면 합쳐 둔 두 행이 한 논문에 함께 적혔다(같은 사람이면 생기지 않는다 — 저자 스펙 §17.6).
        const first = kept.find((k) => k.authorId === r.authorId);
        if (first && r.s2AuthorId != null && first.s2AuthorId != null && r.s2AuthorId !== first.s2AuthorId) {
          console.warn(`[paper-authors] 한 논문(${paperId})에 같은 저자 행으로 풀린 두 S2 id(${first.s2AuthorId}·${r.s2AuthorId}) — 합치기를 다시 볼 것`);
        }
        return;
      }
      seen.add(r.authorId);
      kept.push({ ...r, position: i });
    });

    await tx.delete(paperAuthors).where(eq(paperAuthors.paperId, paperId));
    const values = kept.map((k) => {
      const c = carry.get(k.authorId);
      return {
        paperId, authorId: k.authorId, position: k.position, affiliation: c?.affiliation ?? null, affiliations: c?.affiliations ?? [],
        listedName: k.listedName.trim() === "" ? null : k.listedName.trim(), listedS2AuthorId: k.s2AuthorId || null,
      };
    });
    for (let i = 0; i < values.length; i += CHUNK) {
      // 위에서 중복을 걸렀지만 그대로 둔다 — 같은 저자 두 번(같은 논문)의 마지막 방어.
      await tx.insert(paperAuthors).values(values.slice(i, i + CHUNK)).onConflictDoNothing();
    }

    const same = existing.length === kept.length
      && existing.every((e, i) => e.position === kept[i].position && e.authorId === kept[i].authorId);
    const sequenceChanged = existing.length > 0 && !same;
    if (sequenceChanged || (existing.length === 0 && kept.length > 0)) {
      await tx
        .update(papers)
        .set({ printedAffiliations: null })
        .where(and(eq(papers.id, paperId), isNotNull(papers.printedAffiliations)));
    }

    // ③ S2 문자열 — 빈 칸 ∧ 그 행의 S2 id = 이 항목의 S2 id일 때만(머리주석). S2 id 없는 항목·빈 목록은 보내지도 않는다.
    const fills = kept.filter((k) => k.s2AuthorId != null && k.s2AuthorId !== "" && k.s2Affiliations.length > 0);
    for (let i = 0; i < fills.length; i += CHUNK) {
      const tuples = fills.slice(i, i + CHUNK)
        .map((k) => sql`(${k.authorId}::uuid, ${k.s2AuthorId}::text, ${JSON.stringify(k.s2Affiliations)}::jsonb)`);
      await tx.execute(sql`
        update authors as a set s2_affiliations = v.affiliations
        from (values ${sql.join(tuples, sql`, `)}) as v(id, s2_author_id, affiliations)
        where a.id = v.id and a.s2_author_id = v.s2_author_id and a.s2_affiliations = '[]'::jsonb`);
    }
    await refreshAuthorAliases(tx, [...existing.map((e) => e.authorId), ...kept.map((k) => k.authorId)]);
    return { sequenceChanged };
  });
}
