// 정체성 블록 ⑧(저자 스펙 §9 · §5.3) — 접이식: S2 id·alias id·겹침 k/N·수동 S2 id 지정 폼·정체성 이력(원장
// 최신순: 시각·action 라벨·before→after 요약·reason·actor·[되돌리기])·"정체성 재검증" 버튼.
//   • [되돌리기] 노출 = 그 술어(actor llm ∧ action ∈ {verify, correct, profile_set} ∧ reverted_by_id null)를
//     만족하는 **최신 1행에만** — 되돌리기는 스택이다(logic.ts NEWER_ROW_FIRST: 옛 행만 되감으면 뒤 행이
//     세운 지표·verdict가 남아 원장이 현실과 갈라진다). 목록은 이미 최신순이라 첫 일치가 그 행이다.
//     그보다 뒤에 사람 확정 행(확인·지정)이 있으면 버튼을 달지 않는다(logic.ts HUMAN_AFTER — 같은 규칙).
//   • reverted_by_id ≠ null → "되돌림" 배지·버튼 숨김.
//   • 재검증 버튼 = ambiguous·reverted·attempts ≥ 3(사용자 명시 행위 — 그 밖엔 자동 재교정 루프 차단이 우선).
//   • [맞다 — 이 프로필로 확정] = ambiguous ∧ S2 id 있음(2026-10-04 인박스 — 인박스 저자 카드와 같은 확정 API).
// 서버 순수 렌더 + 클라 조각 4종(author-identity-controls.tsx)을 자리마다 심는다.

import type { AuthorDetail } from "@/classify/lens-queries";
import { fmtAbs, fmtDayKo } from "@/app/format-time";
import { identityRowLabel, newestRevertibleRevisionId, summarizeIdentityChange } from "@/app/authors/author-labels";
import { AuthorConfirmButton, AuthorReverifyButton, AuthorRevertButton, AuthorS2IdForm } from "@/app/authors/author-identity-controls";
import { MANAGE_IDENTITY } from "@/institutions/position-words";
import { FS } from "@/app/home/home-scale";

/** 원장 행을 남긴 쪽 — 화면 말(자동 판정 · 사람 — 기관 스펙 §17.1 규칙 3: 원장 값 llm·user를 그대로 내지 않는다). */
const ACTOR_TEXT: Record<"llm" | "user", string> = { llm: "자동 판정", user: "사람" };

/** `▸ 관리` 안의 절(저자 페이지 2단계 — 기관 스펙 §17.4 저자): 제목 `신원 확인 기록 N건` 아래 S2 id·겹침·폼·이력. h3 = 관리 절 제목 글꼴(페이지가 준다). */
export function AuthorIdentityBlock({ detail: d, headingStyle }: { detail: AuthorDetail; headingStyle?: React.CSSProperties }) {
  const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
  const showReverify = d.identityVerdict === "ambiguous" || d.identityVerdict === "reverted" || d.verifyAttempts >= 3;
  // [맞다 — 이 프로필로 확정] = ambiguous ∧ S2 id 있음(API confirm 가드와 같은 말 — 없으면 409·400). 인박스 저자 카드 1번 행동과 같은 API.
  const confirmS2Id = d.identityVerdict === "ambiguous" ? d.s2AuthorId : null;
  // 목록은 원장 최신순(lens-queries orderBy desc createdAt) — 첫 일치 = 아직 서 있는 가장 최신 llm 행. 그보다 뒤에 사람 확정
  // 행이 있으면 버튼 없음(서버 identity-revert가 409로 막는 것과 같은 규칙 — author-labels newestRevertibleRevisionId).
  const newestRevertibleId = newestRevertibleRevisionId(d.identityRevisions);
  const overlapText = d.overlap == null
    ? "Semantic Scholar 논문 목록 없음"
    : d.overlap.undecidable ? `Semantic Scholar 논문 목록과 겹침 판정 불가(절단) · ${d.overlap.k}/${d.overlap.n}` : `Semantic Scholar 논문 목록과 겹침 ${d.overlap.k}/${d.overlap.n}`;
  return (
    <section>
      <h3 style={headingStyle}>{`${MANAGE_IDENTITY} ${d.identityRevisions.length}건`}</h3>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginTop: 8, ...muted }}>
        <span>Semantic Scholar 저자 id {d.s2AuthorId ?? "—"}</span>
        {d.s2IdAliases.length > 0 && <span>옛 id {d.s2IdAliases.join(" · ")}</span>}
        <span>{overlapText}</span>
        {confirmS2Id != null && <AuthorConfirmButton authorId={d.authorId} s2AuthorId={confirmS2Id} />}
        <AuthorS2IdForm authorId={d.authorId} currentS2Id={d.s2AuthorId} />
        {showReverify && <AuthorReverifyButton authorId={d.authorId} snapshotPresent={d.profileSnapshot != null} />}
      </div>
      {d.identityRevisions.map((r) => {
        const revertible = r.id === newestRevertibleId;
        const detailText = [r.verdict, summarizeIdentityChange(r.before, r.after), r.reason].filter((x) => x != null).join(" · ");
        return (
          // 모자라면 접는다(2026-11-27 Reflow — 320에서 고정 칸 뒤 "되돌리기"가 화면 밖으로 밀렸다): 내용 칸 최소 120 → 넓으면 한 줄, 좁으면 내용·단추가 다음 줄.
          <div key={r.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 8, rowGap: 2, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
            <span style={{ ...muted, flex: "0 0 140px" }}>{`${fmtDayKo(r.createdAt)} ${fmtAbs(r.createdAt).slice(6)}`}</span>
            <span style={{ flex: "0 0 72px", fontSize: FS[0], color: "var(--text)" }}>{identityRowLabel(r)}</span>
            <span style={{ ...muted, flex: "0 0 56px" }}>{ACTOR_TEXT[r.actor]}</span>
            <span style={{ ...muted, flex: "1 1 120px", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={detailText}>{detailText}</span>
            {r.revertedById != null && <span style={{ ...muted, flex: "0 0 auto" }}>되돌림</span>}
            {revertible && <AuthorRevertButton authorId={d.authorId} revisionId={r.id} />}
          </div>
        );
      })}
    </section>
  );
}
