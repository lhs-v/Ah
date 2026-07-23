// 정리 노트 뷰(H-1 §5) — 허브 개요 탭 예약석(paper-tabs 주석: "D-2c 위키 뷰의 예약석")의 실현.
// 페이지=뷰: paper_notes.sections를 조립 렌더. H-1b(사용자 검수): 본문 글씨 확대(한눈에)·앵커 칩을
// 클릭 점프 버튼으로(NoteAnchorChips — 리더 jumpTo 재사용)·md 다이어그램/표를 위한 넓은 markdown 스타일.
// verified=false는 "미배치"(원문 대조 실패 — §4 정직 표기). KaTeX CSS는 layout 전역 로드(관례).
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { NOTE_SECTIONS, type NoteSections } from "@/notes/types";
import { noteToMarkdown } from "@/notes/to-markdown";
import NoteAnchorChips from "./note-anchor-chips";
import NoteCopyButton from "./note-copy-button";

export default function NoteView({ title, sections, model, createdAt }: { title: string; sections: NoteSections; model: string; createdAt: Date }) {
  const visible = NOTE_SECTIONS.filter((s) => sections[s.key]?.status !== "na");
  return (
    <div className="note-view" style={{ display: "flex", flexDirection: "column", gap: 26 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 11.5, color: "var(--muted)" }}>
          정리 노트 · {model} · {createdAt.toISOString().slice(0, 10)} — 인용 칩(↳)을 누르면 원문 해당 위치로 이동
        </p>
        <NoteCopyButton markdown={noteToMarkdown(title, sections)} />
      </div>
      {visible.map((s) => {
        const sec = sections[s.key];
        return (
          <section key={s.key}>
            {/* 섹션 라벨은 h 태그가 아닌 div[role=heading] — globals `.note-view h1~h4`(md 내부 강등 규칙)의
                영향을 받지 않아 항상 md 내부 heading보다 크다(H-1e B 위계 역전 수정의 핵심). */}
            <div role="heading" aria-level={3} style={{ fontSize: 15.5, fontWeight: 700, margin: "0 0 8px", color: "var(--text)", letterSpacing: -0.1 }}>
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
