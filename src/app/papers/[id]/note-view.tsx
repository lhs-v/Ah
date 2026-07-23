// 정리 노트 뷰(H-1 §5) — 허브 개요 탭 예약석(paper-tabs 주석: "D-2c 위키 뷰의 예약석")의 실현.
// 페이지=뷰: paper_notes.sections를 조립 렌더. H-1b(사용자 검수): 본문 글씨 확대(한눈에)·앵커 칩을
// 클릭 점프 버튼으로(NoteAnchorChips — 리더 jumpTo 재사용)·md 다이어그램/표를 위한 넓은 markdown 스타일.
// verified=false는 "미배치"(원문 대조 실패 — §4 정직 표기). KaTeX CSS는 layout 전역 로드(관례).
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { NOTE_SECTIONS, NOTE_GROUP_LABEL, SUMMARY_KEY, getNoteSummary, noteSectionElementId, type NoteSections, type NoteSignals } from "@/notes/types";
import { noteToMarkdown } from "@/notes/to-markdown";
import { anchorSectionColor } from "@/notes/anchor-color";
import NoteAnchorChips from "./note-anchor-chips";
import NoteCopyButton from "./note-copy-button";
import NoteToc, { type TocItem } from "./note-toc";

export default function NoteView({ title, sections, model, createdAt, signals }: { title: string; sections: NoteSections; model: string; createdAt: Date; signals?: NoteSignals }) {
  // 가시 섹션만(na 제외)에 순번(1..N)·id·그룹을 부여 — 목차·그룹 헤더·앵커 점프의 단일 원천.
  const visible = NOTE_SECTIONS.filter((s) => sections[s.key]?.status !== "na").map((s, i) => ({
    ...s,
    num: i + 1,
    id: noteSectionElementId(s.key), // scrollIntoView 대상(목차 클릭 · PDF 앵커 역점프)
  }));
  const toc: TocItem[] = visible.map((s) => ({ id: s.id, num: s.num, label: s.label, group: s.group }));
  // 리드 요약(h1-4 A): 최상단 "이게 무슨 논문인가" 블록. 구 노트(summary 신설 전)는 null → 미표시(하위호환).
  const summary = getNoteSummary(sections);
  const summaryColor = anchorSectionColor(SUMMARY_KEY);
  return (
    <div className="note-view" style={{ display: "flex", flexDirection: "column", gap: 26 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 11.5, color: "var(--muted)" }}>
          정리 노트 · {model} · {createdAt.toISOString().slice(0, 10)} — 인용 칩(↳)을 누르면 원문 해당 위치로 이동
        </p>
        <NoteCopyButton markdown={noteToMarkdown(title, sections)} />
      </div>
      {/* signals.methods 칩(H-1e J): 노트가 짚은 방법(method) 신호를 메타 줄 근처 한 줄로. concepts는 허브
          헤더(page.tsx 태스크·개념 칩)에 이미 있어 중복 회피 — methods만. 빈 배열이면 미렌더. */}
      {signals && signals.methods.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: -14 }}>
          {signals.methods.map((m) => (
            <span
              key={m}
              style={{
                fontSize: 11, padding: "1px 8px", borderRadius: 999,
                border: "1px solid var(--border)", background: "var(--surface)", color: "var(--muted)",
                whiteSpace: "nowrap",
              }}
            >
              {m}
            </span>
          ))}
        </div>
      )}
      {/* 리드 요약(h1-4 A): "이게 무슨 논문인가"를 목차 위 최상단에. 좌측 금색 accent 바 + 약간 큰 글씨.
          앵커 칩(_summary 키 → 금색)으로 근거 원문 점프. 구 노트는 summary=null이라 이 블록이 통째로 빠진다. */}
      {summary && (
        <div style={{ borderLeft: `3px solid ${summaryColor}`, paddingLeft: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)", letterSpacing: 0.4, textTransform: "uppercase", margin: "0 0 6px" }}>
            요약
          </div>
          <div style={{ fontSize: 15.5, lineHeight: 1.7, color: "var(--text)" }}>
            <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>{summary.md}</ReactMarkdown>
          </div>
          <NoteAnchorChips anchors={summary.anchors} sectionKey={SUMMARY_KEY} />
        </div>
      )}
      {/* 목차(C+D ③): 가시 섹션을 순번·그룹으로 나열, 클릭 시 해당 섹션 scrollIntoView(클라 동작). */}
      <NoteToc items={toc} />
      {visible.map((s, i) => {
        const sec = sections[s.key];
        // 그룹 경계(C+D ②): 이 섹션이 새 그룹의 시작이면 위에 그룹 헤더(동기·접근·결과·평가)를 낸다.
        const isGroupStart = i === 0 || visible[i - 1].group !== s.group;
        return (
          <section key={s.key} id={s.id} style={{ scrollMarginTop: 12 }}>
            {isGroupStart && (
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)", letterSpacing: 0.4, textTransform: "uppercase", margin: "0 0 10px" }}>
                {NOTE_GROUP_LABEL[s.group]}
              </div>
            )}
            {/* 섹션 라벨은 h 태그가 아닌 div[role=heading] — globals `.note-view h1~h4`(md 내부 강등 규칙)의
                영향을 받지 않아 항상 md 내부 heading보다 크다(H-1e B 위계 역전 수정의 핵심).
                순번(C+D ①): 라벨 앞에 "N." — 가시 섹션 기준 1..N. */}
            <div role="heading" aria-level={3} style={{ fontSize: 15.5, fontWeight: 700, margin: "0 0 8px", color: "var(--text)", letterSpacing: -0.1 }}>
              <span style={{ color: "var(--muted)", fontWeight: 600, marginRight: 6 }}>{s.num}.</span>
              {s.label}
              {sec.status === "insufficient" && (
                <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 400, color: "var(--muted)" }}>(본문 근거 부족)</span>
              )}
            </div>
            {/* 본문 글씨 확대(사용자 "한눈에"): 14.5px·행간 1.75. md 표·다이어그램은 note-view 스타일(globals.css) 소관. */}
            <div style={{ fontSize: 14.5, lineHeight: 1.75, color: "var(--text)" }}>
              <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>{sec.md}</ReactMarkdown>
            </div>
            {/* H-1d 요구 3: 섹션 key를 넘겨 칩 색 = PDF 앵커 밑줄 색(같은 섹션색). */}
            <NoteAnchorChips anchors={sec.anchors} sectionKey={s.key} />
          </section>
        );
      })}
    </div>
  );
}
