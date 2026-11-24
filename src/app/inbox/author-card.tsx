"use client";

/**
 * 저자 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 author 행) — 무대 계약(stage-contract.ts)만 지킨다. 카드는 두 가지(로더
 * src/inbox/load-author.ts — 술어가 겹치지 않는다):
 *
 * ① 신원 — 질문 "이 S2 프로필이 서재의 이 저자인가?" — 근거: 이름 · S2 프로필(외부) · 서재 논문(제목 3 + 나머지 수) · 겹침 k/N(저자 상세와
 * 같은 computeOverlap — 로더 주석) · 최신 원장 사유 · 저자 페이지(정체성 블록 = 기록 화면).
 * 행동(배열 순서 = 버튼 순서):
 *   맞다        — 지금 S2 프로필로 확정(POST /api/authors/[id]/identity {action:"confirm"}). 강조. 검증기를 깨우고 인박스에서는
 *                 되돌릴 수 없다 — 버튼 옆 "되돌릴 수 없음"(누르기 전 표시). 요약이 고치는
 *                 길을 적는다("확정 — 고치려면 저자 페이지에서 다시 지정·재검증"). S2 id가 없는 저자에겐 내지 않는다.
 *   다른 프로필 — S2 id 입력이 필요해 local 행동(계약 registerLocal — Evidence가 입력칸 포커스를 등록)이고, 제출은 저자 페이지와 **같은 폼**(AuthorS2IdForm — 같은 API
 *                 {action:"setS2"})이 decide()로 보고한다. 되돌릴 수 없음(되돌리기 = 다시 지정 — 사용자 행은 원장 되돌리기 대상이 아니다).
 *   재검증 요청 — POST /api/authors/[id]/reverify(author-client reverifyAuthor — 저자 페이지 버튼과 같은 래퍼·같은 응답 문구).
 *                 저자 페이지의 확인창 대신 무대의 "되돌릴 수 없음" 표시가 누르기 전에 알린다. 검증기가 다시 판정하므로 되돌릴 수 없다.
 *
 * ② 지금 소속(2026-11-16 — 저자 스펙 §16.4) — 질문 "이 저자는 지금 어디 소속인가?" — 근거: 이름 · "지금 소속을 출처로 확인하지 못함 · 지금 값 ·
 * 이전 값 · 시도한 달" 한 줄 · 확인하지 못한 까닭 · 검증기가 찾은 곳(이름·페이지(외부)·그 페이지의 문장·날짜) · 저자 페이지.
 * 행동:
 *   출처 넣기    — local(계약 registerLocal — 주소 칸 포커스). 소속·출처 주소·그 페이지의 문장 세 칸(검증기 제안으로 미리 채운다)과 [확인하고 적기] —
 *                 POST /api/authors/[id]/affiliation {action:"source"}: 서버가 그 페이지를 받아 문장이 있는지 확인한 뒤에만 적는다(못 찾으면 그 까닭이
 *                 오류 줄로 서고 카드는 덱에 돌아온다). 되돌릴 수 없음(사람이 정한 소속 — 고치려면 다시 넣는다).
 *   모름으로 두기 — {action:"unknown"} — 출처 없이는 적지 않는다(관찰 없음 · 지금 값은 그대로). 되돌리기 = {action:"unknown", undo:true}.
 *   다시 찾기    — 갱신 요청(POST /api/authors/[id]/refresh — 저자 페이지 [갱신]과 같은 래퍼). 검증기가 다음 회차에 다시 찾고, 못 찾으면 카드가
 *                 다시 온다. 되돌릴 수 없음.
 *
 * ③ 같은 사람일 수 있는 두 저자(2026-11-18 — 저자 스펙 §17.4) — 질문 "이 두 저자는 같은 사람인가?" — 근거: 두 저자(이름 · 서재 논문 수 · 해 · 제목 3) ·
 * 이름이 어떻게 이어지나 · 두 저자 모두와 함께 쓴 사람 · 같은 기관 · 엇갈림 · 흔한 이름 · "같은 논문에 함께 적힌 적 없음". 화면 말은 쉬운 말만(기관 스펙
 * §17.1 규칙 — 내부 분류어를 쓰지 않는다). 행동(둘 다 되돌릴 수 있다 — 무대 [되돌리기]):
 *   같은 사람 — 합치기 — POST /api/authors/merge {action:"merge"} — 합쳐질 저자의 논문·소속이 남을 저자로 옮는다. 되돌리기 = {action:"undo_merge"}.
 *   다른 사람           — {action:"distinct"} — 그 쌍은 다시 묻지 않는다. 되돌리기 = {action:"undo_distinct"}.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { confirmAuthorIdentity, reverifyAuthor, type AuthorClientResult } from "@/app/authors/author-client";
import { reverifyMessage } from "@/app/authors/author-labels";
import { AuthorS2IdForm } from "@/app/authors/author-identity-controls";
import { requestEntityRefresh } from "@/app/entity-refresh-client";
import type { AuthorAffiliationItem, AuthorIdentityItem, AuthorItem, AuthorPairItem, AuthorPairSide } from "@/inbox/load-author"; // 타입만(로더는 서버 모듈)
import type { OverlapResult } from "@/verify/author/local-evidence";
import { STREAM_META } from "@/inbox/streams";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";
import type { EvidenceProps, StageAction, StageResult, StreamCard, UndoResult } from "./stage-contract";
import { actionButton, field, mutedLine } from "./stage-parts";
import { leaveAuthorAffiliationUnknown, sourceAuthorAffiliation } from "./author-affiliation-client";
import { markAuthorPairDistinct, mergeAuthorPair, undoAuthorPairDistinct, undoAuthorPairMerge } from "./author-pair-client";

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const linkStyle = { color: "var(--link)" } as const;

/** "다른 프로필" 행동의 local 키 — Evidence가 입력칸 포커스 처리기를 등록한다(계약 registerLocal). */
const OTHER_KEY = "other-profile";
/** "출처 넣기" 행동의 local 키 — 주소 칸 포커스. */
const SOURCE_KEY = "affiliation-source";

/** 지금 소속 카드의 질문·"판단하면" 줄(신원 카드는 STREAM_META.author의 것). */
export const AFFILIATION_QUESTION = "이 저자는 지금 어디 소속인가?";
export const AFFILIATION_EFFECT = "판단하면: 저자의 지금 소속이 출처와 함께 적히거나, 모르는 채로 남는다";

/** 겹침 한 줄 — 저자 상세 정체성 블록과 같은 숫자(computeOverlap), 문장으로. */
export function overlapText(o: OverlapResult | null): string {
  if (o == null) return "S2 논문 목록 없음(프로필 미수확) — 겹침을 셀 수 없음";
  const base = `서재 ${o.n}편 중 ${o.k}편이 S2 목록과 일치`;
  if (!o.undecidable) return base;
  return `${base} — 판정 불가(${o.n === 0 ? "서재 0편" : "S2 목록이 잘림"})`;
}

/** 지금 소속 카드의 첫 줄 — "지금 소속을 출처로 확인하지 못함 · 지금 값 X · 이전 값 Y · 2026년 11월 시도". */
export function affiliationStatusLine(it: Pick<AuthorAffiliationItem, "current" | "previous" | "atMonth">): string {
  const parts = ["지금 소속을 출처로 확인하지 못함"];
  if (it.current != null) parts.push(`지금 값 ${it.current}`);
  if (it.previous != null && it.previous !== it.current) parts.push(`이전 값 ${it.previous}`);
  if (it.atMonth != null) parts.push(`${it.atMonth} 시도`);
  return parts.join(" · ");
}

/** 페이지가 밝힌 날짜(YYYY-MM-DD·YYYY-MM·YYYY) → "2024년 8월 기준". */
export function asOfText(asOf: string | null): string | null {
  const m = asOf == null ? null : /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(asOf);
  if (!m) return null;
  return `${m[1]}년${m[2] ? ` ${Number(m[2])}월` : ""}${m[3] ? ` ${Number(m[3])}일` : ""} 기준`;
}

// ── ① 신원 ───────────────────────────────────────────────────────────────────────────────

function AuthorEvidence({ item: it, from, decide, registerLocal }: EvidenceProps<AuthorIdentityItem>) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => registerLocal(OTHER_KEY, () => inputRef.current?.focus()), [registerLocal]);
  // 지정 제출 → 무대 결정 보고(폼은 요청만 띄우고 끝 — 낙관 갱신·오류 줄은 무대 몫). 제출 시점에 동기로 부른다(계약).
  const report = (pending: Promise<AuthorClientResult<{ ok: true }>>, v: string) =>
    decide(pending.then((r): StageResult =>
      r.ok ? { ok: true, summary: `${it.name} — S2 id ${v} 지정 — 고치려면 다시 지정` } : { ok: false, error: r.error }));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, flexWrap: "wrap" }}>
        <strong style={{ fontSize: FS[1] }}>{it.name}</strong>
        <span style={{ color: "var(--muted)" }}>S2 id {it.s2AuthorId ?? "—"}</span>
        {it.s2Url && (
          <a href={it.s2Url} target="_blank" rel="noreferrer" style={linkStyle}>S2 프로필 ↗</a>
        )}
        <Link href={withFrom(it.pageHref, from)} style={{ ...linkStyle, marginLeft: "auto" }}>저자 페이지 →</Link>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
        <span style={fieldLabel}>서재 논문 {it.libraryCount}편</span>
        {it.paperTitles.length > 0 ? (
          <ul style={{ margin: 0, paddingLeft: GAP.block }}>
            {it.paperTitles.map((t, i) => <li key={i}>{t}</li>)}
            {it.morePapers > 0 && <li style={{ listStyle: "none", color: "var(--muted)" }}>외 {it.morePapers}편</li>}
          </ul>
        ) : (
          <p style={mutedLine}>서재에 이 저자의 논문이 없습니다</p>
        )}
      </div>
      <p style={{ margin: 0 }}>
        <span style={fieldLabel}>겹침 </span>{overlapText(it.overlap)}
      </p>
      {it.reason && (
        <p style={{ margin: 0 }}>
          <span style={fieldLabel}>최근 판정 사유 </span>{it.reason}
        </p>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: GAP.inner, flexWrap: "wrap" }}>
        <span style={fieldLabel}>{it.s2AuthorId == null ? "S2 id" : "다른 프로필의 S2 id"}</span>
        <AuthorS2IdForm authorId={it.authorId} currentS2Id={it.s2AuthorId} inputRef={inputRef} onSubmit={report} />
      </div>
    </div>
  );
}

/** 재검증 요청 → 무대 결정 보고. 되돌리기 없음(검증기가 다시 판정한다). 요약 = 저자 페이지 버튼과 같은 응답 문구. */
async function reverify(it: AuthorIdentityItem): Promise<StageResult> {
  const r = await reverifyAuthor(it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, summary: `${it.name} — ${reverifyMessage(r.data.warning, it.snapshotPresent)}` };
}

/** 맞다 → 무대 결정 보고. 무대 undo는 없다 — 고치는 길은 저자 페이지의 다시 지정·재검증(요약에 적는다). */
async function confirm(it: AuthorIdentityItem): Promise<StageResult> {
  const r = await confirmAuthorIdentity(it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  // warning(검증기 잡을 받을 공급자 없음)은 재검증 요약처럼 덧붙인다 — 확정은 섰지만 프로필이 바로 오지 않는다.
  const tail = r.data.warning ? ` · ${r.data.warning}` : "";
  return { ok: true, summary: `${it.name} — S2 프로필 ${it.s2AuthorId} 확정 — 고치려면 저자 페이지에서 다시 지정·재검증${tail}` };
}

function identityActions(it: AuthorIdentityItem): StageAction[] {
  const confirmAction: StageAction[] = it.s2AuthorId == null ? [] : [{
    label: "맞다",
    title: "지금 S2 프로필로 확정 — 저자 프로필(정의·링크·소속)을 검증기가 다음 회차에 쓴다",
    irreversible: true, // 검증기를 깨운다 — 고치는 길은 저자 페이지(요약에 적는다)
    run: () => confirm(it),
  }];
  return [
    ...confirmAction,
    {
      label: it.s2AuthorId == null ? "S2 id 지정" : "다른 프로필", // 지금 프로필이 없으면 "다른"이 아니다
      title: "아래 입력칸에 맞는 S2 author id를 넣고 Enter — 정체성 교체 · 지표·프로필 재수확 예약(고치려면 다시 지정)",
      irreversible: true,
      local: OTHER_KEY,
    },
    {
      label: "재검증 요청",
      title: "검증기가 이 저자의 정체성을 처음부터 다시 판정한다(다음 회차)",
      irreversible: true,
      run: () => reverify(it),
    },
  ];
}

// ── ② 지금 소속 ──────────────────────────────────────────────────────────────────────────

/** 출처 넣기 제출(local 행동의 끝 — 배선 테스트가 직접 부른다). 서버가 페이지에서 문장을 확인하지 못하면 그 까닭이 오류 줄로 선다. */
export async function submitSource(it: AuthorAffiliationItem, input: { name: string; url: string; quote: string }): Promise<StageResult> {
  const r = await sourceAuthorAffiliation(it.authorId, input);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, summary: `${it.name} — 지금 소속 ${input.name.trim()}(출처 확인)` };
}

/** 모름으로 두기 → 되돌리기 = 그 표지 걷기(카드가 덱에 돌아온다). */
export async function leaveUnknown(it: AuthorAffiliationItem): Promise<StageResult> {
  const r = await leaveAuthorAffiliationUnknown(it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  return {
    ok: true, summary: `${it.name} — 지금 소속 모름으로 둠`,
    undo: async (): Promise<UndoResult> => {
      const u = await leaveAuthorAffiliationUnknown(it.authorId, true);
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

/** 다시 찾기 = 갱신 요청(검증기 차례). 되돌리기 없음. */
export async function searchAgain(it: AuthorAffiliationItem): Promise<StageResult> {
  const r = await requestEntityRefresh("author", it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  const tail = r.data.warning ? ` · ${r.data.warning}` : "";
  return { ok: true, summary: `${it.name} — 지금 소속 다시 찾기 요청(다음 회차)${tail}` };
}

/** 검증기 제안의 페이지 주소 — 링크로 그릴 수 있는 http(s)만(원장은 쓸 때 이미 걸렀다 — 화면에서 한 번 더). */
const proposedHref = (url: string): string | null => (/^https?:\/\//i.test(url) ? url : null);

function AffiliationEvidence({ item: it, from, decide, registerLocal }: EvidenceProps<AuthorAffiliationItem>) {
  const urlRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => registerLocal(SOURCE_KEY, () => urlRef.current?.focus()), [registerLocal]);
  // 검증기 제안으로 미리 채운다 — 규칙에 걸려 남긴 제안(빈 칸이 있을 수 있다)도 같다: 사람이 맞으면 [확인하고 적기] 한 번(저자 스펙 §16.4).
  const [name, setName] = useState(it.proposed?.name || it.previous || "");
  const [url, setUrl] = useState(it.proposed?.url || "");
  const [quote, setQuote] = useState(it.proposed?.quote || "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    decide(submitSource(it, { name, url, quote })); // 제출 시점에 동기로(계약)
  };
  const asOf = asOfText(it.proposed?.asOf ?? null);
  const href = it.proposed ? proposedHref(it.proposed.url) : null;
  const input = { ...field, width: "100%", maxWidth: "100%", boxSizing: "border-box" as const };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, flexWrap: "wrap" }}>
        <strong style={{ fontSize: FS[1] }}>{it.name}</strong>
        <Link href={withFrom(it.pageHref, from)} style={{ ...linkStyle, marginLeft: "auto" }}>저자 페이지 →</Link>
      </div>
      <p style={{ margin: 0 }}>{affiliationStatusLine(it)}</p>
      {it.reason && (
        <p style={{ margin: 0 }}>
          <span style={fieldLabel}>확인하지 못한 까닭 </span>{it.reason}
        </p>
      )}
      {it.proposed && (
        <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
          <span style={fieldLabel}>검증기가 찾은 곳</span>
          <span>
            {it.proposed.name}
            {it.proposed.name && href && " · "}
            {href && <a href={href} target="_blank" rel="noreferrer" style={{ ...linkStyle, wordBreak: "break-all" }}>{href} ↗</a>}
            {asOf && <span style={{ color: "var(--muted)" }}>{` · ${asOf}`}</span>}
          </span>
          {it.proposed.quote && <q style={{ color: "var(--muted)", wordBreak: "break-word" }}>{it.proposed.quote}</q>}
        </div>
      )}
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
        <span style={fieldLabel}>출처 넣기 — 그 소속을 적은 페이지와 그 페이지의 문장(페이지를 열어 문장이 있는지 확인한 뒤에 적는다)</span>
        <input aria-label="소속" placeholder="소속(그 페이지 표기 그대로)" value={name} onChange={(e) => setName(e.target.value)} style={input} />
        <input ref={urlRef} aria-label="출처 주소" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} style={input} />
        <input aria-label="그 페이지의 문장" placeholder="그 페이지의 문장 그대로(소속 이름 포함)" value={quote} onChange={(e) => setQuote(e.target.value)} style={input} />
        <span><button type="submit" style={actionButton(false)}>확인하고 적기</button></span>
      </form>
    </div>
  );
}

function affiliationActions(it: AuthorAffiliationItem): StageAction[] {
  return [
    {
      label: "출처 넣기",
      title: "아래 칸에 그 소속을 적은 페이지 주소와 그 페이지의 문장을 넣고 [확인하고 적기] — 페이지에서 문장을 확인한 뒤에만 적는다",
      irreversible: true, // 사람이 정한 소속 — 고치려면 다시 넣는다
      local: SOURCE_KEY,
    },
    {
      label: "모름으로 두기",
      title: "출처 없이는 소속을 적지 않는다 — 이 카드만 닫는다(지금 값은 그대로 · 되돌릴 수 있다)",
      run: () => leaveUnknown(it),
    },
    {
      label: "다시 찾기",
      title: "검증기가 다음 회차에 이 저자의 지금 소속을 다시 찾는다 — 못 찾으면 카드가 다시 온다",
      irreversible: true,
      run: () => searchAgain(it),
    },
  ];
}

// ── ③ 같은 사람일 수 있는 두 저자 ────────────────────────────────────────────────────────────

/** 두 저자 카드의 질문·"판단하면" 줄. */
export const PAIR_QUESTION = "이 두 저자는 같은 사람인가?";
export const PAIR_EFFECT = "판단하면: 같은 사람이면 두 저자가 한 사람으로 합쳐지고(논문·소속이 함께 보인다), 다른 사람이면 이 둘은 다시 묻지 않는다";

/** 이름이 어떻게 이어지나 — 쉬운 말. */
export function pairMatchText(match: AuthorPairItem["match"]): string {
  switch (match) {
    case "exact": return "이름이 같다(대소문자·발음 기호·띄어쓰기·하이픈만 다름)";
    case "middle": return "첫 이름이 같고 가운데 이름만 다르다";
    case "initial": return "한쪽은 이름을 머리글자로 적었다";
    case "prefix": return "한쪽 이름이 다른 쪽 이름의 앞부분이다(줄여 부르는 이름일 수 있다)";
  }
}

/** 판단을 돕는 줄들(순서 고정) — 렌더 테스트가 문장을 핀한다. */
export function pairEvidenceLines(it: AuthorPairItem): string[] {
  const lines = [pairMatchText(it.match)];
  if (it.closeCoauthors > 0) {
    const more = it.closeCoauthors - it.closeCoauthorNames.length;
    lines.push(`두 저자 모두와 논문을 함께 쓴 사람 ${it.closeCoauthors}명: ${it.closeCoauthorNames.join(" · ")}${more > 0 ? ` 외 ${more}명` : ""}`);
  }
  if (it.reportCoauthors > 0) lines.push(`저자가 50명 넘는 논문들에서 두 저자 모두와 함께 적힌 사람 ${it.reportCoauthors}명`);
  for (const s of it.sameInstitution) {
    const [a, b] = s.years;
    lines.push(`두 저자 모두 ${s.name} 소속으로 적힘 — ${a === b ? `${a}년` : `${a}년 · ${b}년`} 논문`);
  }
  if (it.sameInstitution.length === 0 && it.sameOrg) lines.push("저자 표시 없이 같은 기관이 적힌 논문에 두 저자가 각각 있다");
  if (it.conflict) lines.push("같은 무렵 서로 다른 기관 소속으로 적혔다");
  if (it.common) lines.push("흔한 이름이다 — 서재에 비슷한 이름의 저자가 여럿 있다");
  lines.push("두 저자가 같은 논문에 함께 적힌 적은 없다");
  return lines;
}

function PairSide({ side, label, from }: { side: AuthorPairSide; label: string; from: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, flex: "1 1 240px", minWidth: 0 }}>
      <span style={fieldLabel}>{label}</span>
      <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, flexWrap: "wrap" }}>
        <strong style={{ fontSize: FS[1] }}>{side.name}</strong>
        <span style={{ color: "var(--muted)" }}>서재 논문 {side.libraryCount}편{side.years ? ` · ${side.years}` : ""}</span>
        <Link href={withFrom(side.pageHref, from)} style={linkStyle}>저자 페이지 →</Link>
      </div>
      {side.paperTitles.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: GAP.block }}>
          {side.paperTitles.map((t, i) => <li key={i}>{t}</li>)}
          {side.morePapers > 0 && <li style={{ listStyle: "none", color: "var(--muted)" }}>외 {side.morePapers}편</li>}
        </ul>
      )}
    </div>
  );
}

function PairEvidence({ item: it, from }: EvidenceProps<AuthorPairItem>) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <div style={{ display: "flex", gap: GAP.block, flexWrap: "wrap" }}>
        <PairSide side={it.canonical} label="남을 저자" from={from} />
        <PairSide side={it.absorbed} label="합쳐질 저자" from={from} />
      </div>
      <ul style={{ margin: 0, paddingLeft: GAP.block }}>
        {pairEvidenceLines(it).map((l, i) => <li key={i}>{l}</li>)}
      </ul>
    </div>
  );
}

/** 같은 사람 — 합치기 → 되돌리기 = 합치기 되돌리기(카드가 덱에 돌아온다). */
export async function mergePair(it: AuthorPairItem): Promise<StageResult> {
  const r = await mergeAuthorPair(it.canonical.authorId, it.absorbed.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  const relationId = r.data.relationId;
  return {
    ok: true, summary: `${it.absorbed.name} → ${it.canonical.name} 같은 사람으로 합침`,
    undo: async (): Promise<UndoResult> => {
      const u = await undoAuthorPairMerge(relationId);
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

/** 다른 사람 → 되돌리기 = 그 판단 걷기. */
export async function distinctPair(it: AuthorPairItem): Promise<StageResult> {
  const r = await markAuthorPairDistinct(it.canonical.authorId, it.absorbed.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  const relationId = r.data.relationId;
  return {
    ok: true, summary: `${it.canonical.name} · ${it.absorbed.name} 다른 사람`,
    undo: async (): Promise<UndoResult> => {
      const u = await undoAuthorPairDistinct(relationId);
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

function pairActions(it: AuthorPairItem): StageAction[] {
  return [
    { label: "같은 사람 — 합치기", title: `${it.absorbed.name}의 논문·소속을 ${it.canonical.name}으로 모은다(되돌릴 수 있다)`, run: () => mergePair(it) },
    { label: "다른 사람", title: "두 저자를 따로 둔다 — 이 둘은 다시 묻지 않는다(되돌릴 수 있다)", run: () => distinctPair(it) },
  ];
}

// ── 카드 ──────────────────────────────────────────────────────────────────────────────────

function AuthorCardEvidence(props: EvidenceProps<AuthorItem>) {
  const { item } = props;
  if (item.kind === "affiliation") return <AffiliationEvidence {...props} item={item} />;
  if (item.kind === "pair") return <PairEvidence {...props} item={item} />;
  return <AuthorEvidence {...props} item={item} />;
}

export const authorCard: StreamCard<AuthorItem> = {
  // 신원 카드 id는 저자 id 그대로(옛 카드와 같다) · 소속 카드·두 저자 카드는 접두 — 한 흐름 안에서 유일.
  idOf: (it) => (it.kind === "affiliation" ? `affiliation:${it.authorId}` : it.kind === "pair" ? `pair:${it.canonical.authorId}:${it.absorbed.authorId}` : it.authorId),
  label: (it) => (it.kind === "affiliation" ? `${it.name} — 지금 소속` : it.kind === "pair" ? `${it.canonical.name} · ${it.absorbed.name}` : it.name),
  question: (it) => (it.kind === "affiliation" ? AFFILIATION_QUESTION : it.kind === "pair" ? PAIR_QUESTION : STREAM_META.author.question),
  effect: (it) => (it.kind === "affiliation" ? AFFILIATION_EFFECT : it.kind === "pair" ? PAIR_EFFECT : STREAM_META.author.effect),
  actions: (it) => (it.kind === "affiliation" ? affiliationActions(it) : it.kind === "pair" ? pairActions(it) : identityActions(it)),
  Evidence: AuthorCardEvidence,
};
